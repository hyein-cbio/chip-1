import { midiToFreq } from "../model/theory.ts";
import type {
  BassStyle,
  ChannelConfig,
  ChannelId,
  ChipEngineId,
  DrumStyle,
  MelodicStyle,
  PulseDuty,
  Song,
} from "../model/types.ts";
import { gridFrame, scheduleTriplets, type TripletAttack } from "./timing.ts";
import { STEPS_PER_PATTERN } from "../model/types.ts";
import { createHardwareChipDriver, type HardwareChipDriver } from "./chips.ts";

export const SAMPLE_RATE = 44100;

interface MelodicVoice {
  active: boolean;
  channelId: ChannelId;
  pitch: number;
  baseFreq: number;
  phase: number;
  age: number;
  gateDuration: number;
  releaseAge: number;
  releasing: boolean;
  velocity: number;
  duty: PulseDuty;
  style: MelodicStyle | BassStyle;
  kind: "pulse" | "triangle";
  envLevel: number;
  releaseStartLevel: number;
  isPreview: boolean;
}

interface HwGate {
  active: boolean;
  remainingSamples: number;
  elapsedSamples: number;
  basePitch: number;
  style: MelodicStyle | BassStyle;
  level: number;
}

interface DrumVoice {
  active: boolean;
  lane: number;
  age: number;
  duration: number;
  velocity: number;
  phase: number;
  lfsr: number;
  lfsrCounter: number;
  lfsrOut: number;
  hpPrevIn: number;
  hpPrevOut: number;
  kitStyle: DrumStyle;
}

export type PlayMode = "pattern" | "song";

export interface PlaybackState {
  playing: boolean;
  mode: PlayMode;
  patternIndex: number;
  orderIndex: number;
  step: number;
}

function polyBlep(t: number, dt: number): number {
  if (dt <= 0) return 0;
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

function nesTriangle(phase: number, bits = 4): number {
  const levels = 1 << bits;
  const idx = Math.floor(phase * levels * 2) % (levels * 2);
  const step = idx < levels ? idx : levels * 2 - 1 - idx;
  return (step / (levels - 1)) * 2 - 1;
}

function smoothTriangle(phase: number): number {
  return 1 - 4 * Math.abs(Math.round(phase - 0.25) - (phase - 0.25));
}

export class ChipSynth {
  private song: Song;
  private readonly timelineStartBar: number;
  private playing = false;
  private mode: PlayMode = "pattern";
  private activePatternIndex = 0;
  private orderIndex = 0;
  private currentStep = 0;
  private sampleInStep = 0;
  private stepTriggered = false;
  private tripletAttacks: TripletAttack[] = [];
  private tripletIndex = 0;
  private stepStartFrame = 0;
  private stepFrameCount = 0;

  // Real open-source WASM hardware chip driver (null when using built-in "dsp")
  private hwDriver: HardwareChipDriver | null = null;
  private hwGates: [HwGate, HwGate, HwGate] = [
    { active: false, remainingSamples: 0, elapsedSamples: 0, basePitch: 60, style: "lead", level: 0 },
    { active: false, remainingSamples: 0, elapsedSamples: 0, basePitch: 60, style: "pluck", level: 0 },
    { active: false, remainingSamples: 0, elapsedSamples: 0, basePitch: 48, style: "bass", level: 0 },
  ];
  private hwDrumActivity = 0;
  private chipSwitchSeq = 0;

  // Built-in pure-TS DSP voices (used when chip === "dsp" or as layered drum support)
  private channelVoices: [MelodicVoice | null, MelodicVoice | null, MelodicVoice | null] = [
    null,
    null,
    null,
  ];
  private previewVoices: MelodicVoice[] = [];
  private drumVoices: DrumVoice[] = [];

  // Telemetry for TUI Braille oscilloscope & VU meters
  public readonly scope = new Float32Array(256);
  private scopeWritePos = 0;
  public readonly channelLevels = new Float32Array(4);
  public masterLevel = 0;
  private masterVolume = 0.88;

  // Reusable scratch buffers for hardware chip stereo rendering
  private hwBufL = new Float32Array(2048);
  private hwBufR = new Float32Array(2048);

  constructor(song: Song, timelineStartBar = 0) {
    this.timelineStartBar = timelineStartBar;
    this.song = song;
  }

  public get activeChipId(): ChipEngineId {
    return this.hwDriver ? this.hwDriver.id : "dsp";
  }

  public describeChannelPatch(chId: ChannelId): string {
    const cfg = this.song.channels[chId];
    if (this.hwDriver) {
      return this.hwDriver.describePatch(chId, cfg);
    }
    if (cfg.kind === "pulse") return `${Math.round(cfg.duty * 100)}% ${cfg.style}`;
    return String(cfg.style);
  }

  /** Load a driver without changing the live song or its audio engine. */
  public async prepareChipDriver(id: ChipEngineId): Promise<HardwareChipDriver | null> {
    const driver = await createHardwareChipDriver(id);
    if (!driver && id !== "dsp") throw new Error(`No hardware driver for ${id}`);
    return driver;
  }

  /**
   * Hot-swaps the active real WASM hardware sound chip (or built-in DSP) for the chip the song names.
   * The song is the user's document: a driver that fails to load leaves it unchanged.
   */
  public async setChipEngine(id: ChipEngineId): Promise<ChipEngineId> {
    const reqId = ++this.chipSwitchSeq;

    if (id === "dsp") {
      if (this.hwDriver) {
        this.hwDriver.allNotesOff();
        this.hwDriver.dispose();
        this.hwDriver = null;
      }
      this.clearHwGates();
      return "dsp";
    }

    if (this.hwDriver && this.hwDriver.id === id) {
      return id;
    }

    let nextDriver: HardwareChipDriver | null;
    try {
      nextDriver = await this.prepareChipDriver(id);
    } catch (err) {
      if (reqId !== this.chipSwitchSeq || this.song.chip !== id) return this.activeChipId;
      throw err;
    }
    if (reqId !== this.chipSwitchSeq || this.song.chip !== id) {
      nextDriver?.dispose();
      return this.activeChipId;
    }

    this.installChipDriver(nextDriver);
    return this.activeChipId;
  }

  /** Take ownership of a prepared driver and invalidate any pending switch. */
  public installChipDriver(nextDriver: HardwareChipDriver | null): void {
    this.chipSwitchSeq++;
    const prev = this.hwDriver;
    this.hwDriver = nextDriver;
    this.clearHwGates();
    this.channelVoices = [null, null, null];
    this.previewVoices.length = 0;
    if (prev) {
      prev.allNotesOff();
      prev.dispose();
    }
  }

  private clearHwGates(): void {
    for (let i = 0; i < 3; i++) {
      this.hwGates[i].active = false;
      this.hwGates[i].remainingSamples = 0;
      this.hwGates[i].level = 0;
    }
    this.hwDrumActivity = 0;
  }

  public setSong(song: Song): void {
    this.song = song;
    this.stepTriggered = false;
    if (this.activePatternIndex >= song.patterns.length) {
      this.activePatternIndex = 0;
    }
    if (this.orderIndex >= song.order.length) {
      this.orderIndex = 0;
    }
  }

  public setPlayMode(mode: PlayMode): void {
    this.mode = mode;
    this.stepTriggered = false;
    if (mode === "song" && this.song.order.length > 0) {
      this.orderIndex = Math.min(this.orderIndex, this.song.order.length - 1);
    }
  }

  public setActivePattern(index: number): void {
    this.activePatternIndex = Math.max(0, Math.min(this.song.patterns.length - 1, index));
    if (this.mode === "pattern") this.stepTriggered = false;
  }

  public seekOrderIndex(index: number): void {
    this.resetToStart();
    this.setOrderIndex(index);
  }

  public setOrderIndex(index: number): void {
    if (this.mode === "song") this.stepTriggered = false;
    if (this.song.order.length === 0) {
      this.orderIndex = 0;
      return;
    }
    this.orderIndex = Math.max(0, Math.min(this.song.order.length - 1, index));
  }

  public setMasterVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol));
  }

  public getPlaybackState(): PlaybackState {
    const patIdx = this.getEffectivePatternIndex();
    return {
      playing: this.playing,
      mode: this.mode,
      patternIndex: patIdx,
      orderIndex: this.orderIndex,
      step: this.currentStep,
    };
  }

  public getEffectivePatternIndex(): number {
    if (this.mode === "song" && this.song.order.length > 0) {
      const idx = this.song.order[this.orderIndex % this.song.order.length] ?? 0;
      return Math.max(0, Math.min(this.song.patterns.length - 1, idx));
    }
    return Math.max(0, Math.min(this.song.patterns.length - 1, this.activePatternIndex));
  }

  /** Frame count for one pass, using the same rounded grid boundaries as playback. */
  public getCycleFrameCount(): number {
    const indices = this.mode === "song" && this.song.order.length > 0
      ? this.song.order
      : [this.activePatternIndex];
    let frames = 0;
    indices.forEach((i, bar) => {
      const step = (bar + (this.mode === "song" ? this.timelineStartBar : 0)) * STEPS_PER_PATTERN;
      frames += this.frameAt(step + (this.song.patterns[i]?.steps ?? STEPS_PER_PATTERN)) - this.frameAt(step);
    });
    return frames;
  }

  public start(resetPosition = false): void {
    if (resetPosition) {
      this.currentStep = 0;
      this.sampleInStep = 0;
      if (this.mode === "song") {
        this.orderIndex = 0;
      }
    }
    this.stepTriggered = false;
    this.playing = true;
  }

  public stop(resetPosition = false): void {
    this.playing = false;
    if (this.hwDriver) {
      this.hwDriver.allNotesOff();
      this.clearHwGates();
    }
    for (let ch = 0; ch < 3; ch++) {
      const v = this.channelVoices[ch];
      if (v && !v.releasing) {
        v.releasing = true;
        v.releaseAge = 0;
        v.releaseStartLevel = v.envLevel;
      }
    }
    if (resetPosition) {
      this.currentStep = 0;
      this.sampleInStep = 0;
      this.orderIndex = 0;
    }
  }

  public resetToStart(): void {
    this.currentStep = 0;
    this.sampleInStep = 0;
    this.orderIndex = 0;
    this.stepTriggered = false;
    this.channelVoices = [null, null, null];
    this.drumVoices.length = 0;
    if (this.hwDriver) {
      this.hwDriver.allNotesOff();
      this.clearHwGates();
    }
  }

  public isActiveSound(): boolean {
    if (this.playing) return true;
    if (this.hwGates.some((g) => g.active || g.level > 0.01)) return true;
    if (this.hwDrumActivity > 0.01) return true;
    if (this.previewVoices.length > 0 || this.drumVoices.length > 0) return true;
    if (this.channelVoices.some((v) => v !== null && v.active)) return true;
    if (this.masterLevel > 0.004) return true;
    return false;
  }

  public dispose(): void {
    this.chipSwitchSeq++; // Do not attach an in-flight chip after closing the editor.
    this.stop(true);
    if (this.hwDriver) {
      this.hwDriver.dispose();
      this.hwDriver = null;
    }
  }

  /** Immediate audition sound on the active real hardware chip (or built-in DSP). */
  public triggerPreview(channelId: ChannelId, pitch: number, lengthSteps = 2): void {
    const ch = this.song.channels[channelId];
    if (channelId === 3) {
      if (this.hwDriver) {
        const handled = this.hwDriver.triggerDrum(pitch, 0.92, ch);
        this.hwDrumActivity = 0.92;
        if (!handled) {
          this.spawnDrum(pitch, 0.9, ch.style as DrumStyle);
        }
      } else {
        this.spawnDrum(pitch, 0.9, ch.style as DrumStyle);
      }
      return;
    }

    const stepSec = 60 / Math.max(40, this.song.bpm) / 4;
    const gateSec = Math.max(0.11, Math.min(0.65, lengthSteps * stepSec * 0.92));

    if (this.hwDriver) {
      this.hwDriver.noteOn(channelId, pitch, 0.88, ch);
      const g = this.hwGates[channelId];
      g.active = true;
      g.remainingSamples = Math.round(gateSec * SAMPLE_RATE);
      g.elapsedSamples = 0;
      g.basePitch = pitch;
      g.style = ch.style as MelodicStyle | BassStyle;
      g.level = 0.88 * ch.volume;
      return;
    }

    const voice = this.makeMelodicVoice(channelId, pitch, gateSec, 0.85, ch, true);
    if (this.previewVoices.length >= 6) {
      this.previewVoices.shift();
    }
    this.previewVoices.push(voice);
  }

  private barStep(): number {
    return this.mode === "song" ? (this.timelineStartBar + this.orderIndex) * STEPS_PER_PATTERN : 0;
  }

  private frameAt(step: number): number {
    return Math.round(gridFrame(step, this.song.bpm, this.song.swing ?? 0, SAMPLE_RATE));
  }

  private triggerTriplets(): number {
    const frame = this.stepStartFrame + this.sampleInStep;
    let attack = this.tripletAttacks[this.tripletIndex];
    while (attack && attack.frame <= frame) {
      if (attack.frame === frame && this.isChannelAudible(attack.channel)) {
        this.triggerMelodic(attack.channel, attack.pitch, attack.velocity, attack.endFrame - frame);
      }
      attack = this.tripletAttacks[++this.tripletIndex];
    }
    return attack ? attack.frame - frame : Infinity;
  }

  private triggerMelodic(channel: 0 | 1 | 2, pitch: number, velocity: number, frames: number): void {
    const config = this.song.channels[channel];
    if (this.hwDriver) {
      this.hwDriver.noteOn(channel, pitch, velocity, config);
      const gate = this.hwGates[channel];
      gate.active = true;
      gate.remainingSamples = frames;
      gate.elapsedSamples = 0;
      gate.basePitch = pitch;
      gate.style = config.style as MelodicStyle | BassStyle;
      gate.level = velocity * config.volume;
    } else {
      this.channelVoices[channel] = this.makeMelodicVoice(channel, pitch, frames / SAMPLE_RATE, velocity, config, false);
    }
  }

  private isChannelAudible(chId: ChannelId): boolean {
    const anySolo = this.song.channels.some((c) => c.solo);
    const ch = this.song.channels[chId];
    if (anySolo) return ch.solo;
    return !ch.muted;
  }

  private triggerStep(step: number): void {
    const patIdx = this.getEffectivePatternIndex();
    const pattern = this.song.patterns[patIdx];
    this.stepStartFrame = this.frameAt(this.barStep() + step);
    this.stepFrameCount = this.frameAt(this.barStep() + step + 1) - this.stepStartFrame;
    this.tripletAttacks = pattern?.triplets
      ? scheduleTriplets(pattern, this.barStep(), this.song.bpm, this.song.swing ?? 0, SAMPLE_RATE) : [];
    this.tripletIndex = 0;
    if (!pattern || this.sampleInStep !== 0) return;

    const stepSec = 60 / Math.max(40, this.song.bpm) / 4;

    for (let chId = 0 as ChannelId; chId < 4; chId = (chId + 1) as ChannelId) {
      if (!this.isChannelAudible(chId)) {
        const gate = chId < 3 ? this.hwGates[chId as 0 | 1 | 2] : null;
        if (this.hwDriver && gate?.active) {
          this.hwDriver.noteOff(chId as 0 | 1 | 2);
          gate.active = false;
        }
        continue;
      }

      const notes = pattern.notes[chId];
      const chCfg = this.song.channels[chId];
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        if (n.step !== step) continue;

        if (chId === 3) {
          if (this.hwDriver) {
            const handled = this.hwDriver.triggerDrum(n.pitch, n.velocity, chCfg);
            this.hwDrumActivity = Math.max(this.hwDrumActivity, n.velocity * chCfg.volume);
            if (!handled) {
              this.spawnDrum(n.pitch, n.velocity, chCfg.style as DrumStyle);
            }
          } else {
            this.spawnDrum(n.pitch, n.velocity, chCfg.style as DrumStyle);
          }
        } else {
          this.triggerMelodic(chId, n.pitch, n.velocity, Math.round(Math.max(0.04, n.length * stepSec * 0.92) * SAMPLE_RATE));
        }
      }
    }
  }

  private makeMelodicVoice(
    channelId: ChannelId,
    pitch: number,
    gateDuration: number,
    velocity: number,
    ch: ChannelConfig,
    isPreview: boolean,
  ): MelodicVoice {
    return {
      active: true,
      channelId,
      pitch,
      baseFreq: midiToFreq(pitch),
      phase: 0,
      age: 0,
      gateDuration,
      releaseAge: 0,
      releasing: false,
      velocity,
      duty: ch.duty,
      style: ch.style as MelodicStyle | BassStyle,
      kind: ch.kind === "triangle" ? "triangle" : "pulse",
      envLevel: 0,
      releaseStartLevel: 0,
      isPreview,
    };
  }

  private spawnDrum(lane: number, velocity: number, kitStyle: DrumStyle): void {
    const durations = [0.16, 0.18, 0.14, 0.19, 0.055, 0.24, 0.17, 0.46];
    const duration = durations[lane] ?? 0.15;
    if (this.drumVoices.length >= 16) {
      this.drumVoices.shift();
    }
    this.drumVoices.push({
      active: true,
      lane,
      age: 0,
      duration,
      velocity,
      phase: 0,
      lfsr: 0x7fff,
      lfsrCounter: 0,
      lfsrOut: 1,
      hpPrevIn: 0,
      hpPrevOut: 0,
      kitStyle,
    });
  }

  private stepMelodicVoice(v: MelodicVoice, dt: number): number {
    if (!v.active) return 0;

    const liveCh = this.song.channels[v.channelId];
    v.duty = liveCh.duty;
    v.style = liveCh.style as MelodicStyle | BassStyle;

    let attack = 0.004;
    let decay = 0.08;
    let sustain = 0.78;
    let release = 0.035;

    if (v.kind === "triangle") {
      attack = 0.003;
      if (v.style === "pluck") {
        decay = 0.12;
        sustain = 0.18;
        release = 0.025;
      } else if (v.style === "sub") {
        attack = 0.008;
        decay = 0.05;
        sustain = 0.9;
        release = 0.04;
      } else {
        decay = 0.04;
        sustain = 0.88;
        release = 0.018;
      }
    } else {
      switch (v.style) {
        case "pluck":
          attack = 0.002;
          decay = 0.13;
          sustain = 0.08;
          release = 0.03;
          break;
        case "staccato":
          attack = 0.002;
          decay = 0.068;
          sustain = 0.02;
          release = 0.02;
          break;
        case "pad":
          attack = 0.04;
          decay = 0.12;
          sustain = 0.78;
          release = 0.11;
          break;
        case "arp+":
        case "arp-":
          attack = 0.003;
          decay = 0.08;
          sustain = 0.72;
          release = 0.03;
          break;
        case "lead":
        default:
          attack = 0.004;
          decay = 0.09;
          sustain = 0.76;
          release = 0.04;
          break;
      }
    }

    if (!v.releasing && v.age >= v.gateDuration) {
      v.releasing = true;
      v.releaseAge = 0;
      v.releaseStartLevel = v.envLevel;
    }

    let env = 0;
    if (v.releasing) {
      v.releaseAge += dt;
      if (v.releaseAge >= release) {
        v.active = false;
        v.envLevel = 0;
        return 0;
      }
      env = v.releaseStartLevel * (1 - v.releaseAge / release);
    } else {
      if (v.age < attack) {
        env = v.age / attack;
      } else if (v.age < attack + decay) {
        const t = (v.age - attack) / decay;
        env = 1 - (1 - sustain) * (1 - Math.exp(-4.5 * t));
      } else {
        env = sustain;
      }
    }
    v.envLevel = env;

    let freq = v.baseFreq;
    if (v.kind === "pulse") {
      if (v.style === "lead" && v.age > 0.11) {
        const vibRamp = Math.min(1, (v.age - 0.11) / 0.12);
        const vib = Math.sin(2 * Math.PI * 5.6 * v.age) * 0.0085 * vibRamp;
        freq *= 1 + vib;
      } else if (v.style === "arp+" || v.style === "arp-") {
        const chord = v.style === "arp+" ? [0, 4, 7] : [0, 3, 7];
        const semi = chord[Math.floor(v.age * 21) % 3];
        freq = midiToFreq(v.pitch + semi);
      }
    } else if (v.kind === "triangle" && v.style === "pluck" && v.age < 0.025) {
      freq *= 1 + 0.18 * (1 - v.age / 0.025);
    }

    const phaseInc = freq * dt;
    v.phase += phaseInc;
    if (v.phase >= 1) v.phase -= Math.floor(v.phase);
    v.age += dt;

    let sample = 0;
    if (v.kind === "pulse") {
      const duty = v.duty;
      sample = v.phase < duty ? 1 : -1;
      sample += polyBlep(v.phase, phaseInc);
      let shifted = v.phase - duty;
      if (shifted < 0) shifted += 1;
      sample -= polyBlep(shifted, phaseInc);
      sample *= 0.42;
    } else {
      if (v.style === "sub") {
        sample = (smoothTriangle(v.phase) * 0.65 + Math.sin(2 * Math.PI * v.phase) * 0.35) * 0.78;
      } else if (v.style === "grit") {
        sample = nesTriangle(v.phase, 3) * 0.68;
      } else {
        sample = nesTriangle(v.phase, 4) * 0.76;
      }
    }

    return sample * env * v.velocity;
  }

  private clockLfsr(d: DrumVoice, rateHz: number, shortMode: boolean): number {
    d.lfsrCounter += rateHz / SAMPLE_RATE;
    while (d.lfsrCounter >= 1) {
      d.lfsrCounter -= 1;
      const bit0 = d.lfsr & 1;
      const tap = shortMode ? (d.lfsr >> 6) & 1 : (d.lfsr >> 1) & 1;
      const fb = bit0 ^ tap;
      d.lfsr = ((d.lfsr >> 1) | (fb << 14)) & 0x7fff;
      if (d.lfsr === 0) d.lfsr = 0x7fff;
      d.lfsrOut = d.lfsr & 1 ? 1 : -1;
    }
    return d.lfsrOut;
  }

  private stepDrumVoice(d: DrumVoice, dt: number): number {
    if (!d.active) return 0;
    const t = d.age;
    if (t >= d.duration) {
      d.active = false;
      return 0;
    }
    d.age += dt;

    const pitchScale = d.kitStyle === "gameboy" ? 1.12 : d.kitStyle === "arcade" ? 0.94 : 1.0;
    let out = 0;

    switch (d.lane) {
      case 0: {
        const env = Math.exp(-t * 24);
        const freq = (46 + 150 * Math.exp(-t * 48)) * pitchScale;
        d.phase += freq * dt;
        if (d.phase >= 1) d.phase -= 1;
        const body = nesTriangle(d.phase, 4) * 0.55 + Math.sin(2 * Math.PI * d.phase) * 0.55;
        const click = t < 0.007 ? this.clockLfsr(d, 14000, false) * (1 - t / 0.007) * 0.35 : 0;
        out = (body * env + click) * 0.95;
        break;
      }
      case 1: {
        const bodyEnv = Math.exp(-t * 32);
        const noiseEnv = Math.exp(-t * 19);
        const freq = (130 + 110 * Math.exp(-t * 50)) * pitchScale;
        d.phase += freq * dt;
        if (d.phase >= 1) d.phase -= 1;
        const body = nesTriangle(d.phase, 4) * bodyEnv * 0.52;
        const noise = this.clockLfsr(d, 15500 * pitchScale, false) * noiseEnv * 0.62;
        out = (body + noise) * 0.85;
        break;
      }
      case 2: {
        const tap =
          t < 0.011 ? 1 : t < 0.022 ? 0.3 : t < 0.033 ? 0.95 : Math.exp(-(t - 0.033) * 24);
        const n = this.clockLfsr(d, 13000 * pitchScale, false);
        const hp = n - d.hpPrevIn + 0.72 * d.hpPrevOut;
        d.hpPrevIn = n;
        d.hpPrevOut = hp;
        out = hp * tap * 0.48;
        break;
      }
      case 3: {
        const env = Math.exp(-t * 16);
        const freq = (95 + 175 * Math.exp(-t * 22)) * pitchScale;
        d.phase += freq * dt;
        if (d.phase >= 1) d.phase -= 1;
        out = nesTriangle(d.phase, 4) * env * 0.82;
        break;
      }
      case 4: {
        const env = Math.exp(-t * 72);
        const n = this.clockLfsr(d, 22000 * pitchScale, true);
        const hp = n - d.hpPrevIn + 0.65 * d.hpPrevOut;
        d.hpPrevIn = n;
        d.hpPrevOut = hp;
        out = hp * env * 0.36;
        break;
      }
      case 5: {
        const env = Math.exp(-t * 12);
        const n = this.clockLfsr(d, 20000 * pitchScale, true);
        const hp = n - d.hpPrevIn + 0.68 * d.hpPrevOut;
        d.hpPrevIn = n;
        d.hpPrevOut = hp;
        out = hp * env * 0.34;
        break;
      }
      case 6: {
        const env = Math.exp(-t * 14);
        const freq = (140 + 1050 * Math.exp(-t * 24)) * pitchScale;
        d.phase += freq * dt;
        if (d.phase >= 1) d.phase -= 1;
        out = (d.phase < 0.25 ? 1 : -1) * env * 0.42;
        break;
      }
      case 7:
      default: {
        const env = Math.exp(-t * 6.5);
        const n = this.clockLfsr(d, 17000 * pitchScale, t < 0.08);
        const hp = n - d.hpPrevIn + 0.78 * d.hpPrevOut;
        d.hpPrevIn = n;
        d.hpPrevOut = hp;
        out = hp * env * 0.34;
        break;
      }
    }

    return out * d.velocity;
  }

  /**
   * Renders `frames` stereo Int16 samples into `out`.
   * Uses the active real WASM hardware chip (NES / Game Boy / YM2413 / SID / YM2612)
   * when loaded, or the built-in pure-TS DSP engine in "dsp" mode.
   */
  public renderBlock(out: Int16Array, frames: number, stopAtSongEnd = false): boolean {
    if (this.hwDriver) {
      return this.renderHardwareBlock(out, frames, stopAtSongEnd);
    }
    return this.renderDspBlock(out, frames, stopAtSongEnd);
  }

  private renderHardwareBlock(out: Int16Array, frames: number, stopAtSongEnd: boolean): boolean {
    const driver = this.hwDriver!;
    const dt = 1 / SAMPLE_RATE;
    let wrappedEnd = false;
    let masterPeak = 0;
    let drumPeak = 0;
    let offset = 0;

    if (this.hwBufL.length < frames) {
      this.hwBufL = new Float32Array(frames);
      this.hwBufR = new Float32Array(frames);
    }

    // Process in fine 64-sample slices (~1.45ms) so step triggers, gate-offs, and arps stay ultra-tight
    while (offset < frames) {
      let chunk = Math.min(64, frames - offset);

      if (this.playing) {
        if (!this.stepTriggered) {
          this.triggerStep(this.currentStep);
          this.stepTriggered = true;
        }
        chunk = Math.min(chunk, Math.max(1, this.stepFrameCount - this.sampleInStep), this.triggerTriplets());
      }
      for (const gate of this.hwGates) if (gate.active) chunk = Math.min(chunk, gate.remainingSamples);

      // Advance hardware channel gates & 8-bit chip arpeggios
      for (let ch = 0 as 0 | 1 | 2; ch < 3; ch = (ch + 1) as 0 | 1 | 2) {
        const g = this.hwGates[ch];
        if (!g.active) {
          g.level *= 0.88;
          continue;
        }
        g.remainingSamples -= chunk;
        g.elapsedSamples += chunk;

        // Hardware chip arpeggio (updates real frequency registers at ~20Hz!)
        if (g.style === "arp+" || g.style === "arp-") {
          const prevTick = Math.floor(((g.elapsedSamples - chunk) / SAMPLE_RATE) * 20);
          const curTick = Math.floor((g.elapsedSamples / SAMPLE_RATE) * 20);
          if (curTick !== prevTick) {
            const offsets = g.style === "arp+" ? [0, 4, 7] : [0, 3, 7];
            driver.setPitch(ch, g.basePitch + offsets[curTick % 3]);
          }
        }

      }

      driver.renderStereo(this.hwBufL, this.hwBufR, chunk);
      for (const ch of [0, 1, 2] as const) {
        const gate = this.hwGates[ch];
        if (gate.active && gate.remainingSamples <= 0) {
          driver.noteOff(ch);
          gate.active = false;
        }
      }

      const drumCh = this.song.channels[3];
      const drumVol = drumCh.volume * 0.78;
      const drumPanAngle = ((drumCh.pan + 1) * Math.PI) / 4;
      const drumGainL = Math.cos(drumPanAngle) * Math.SQRT2;
      const drumGainR = Math.sin(drumPanAngle) * Math.SQRT2;
      const gain = this.masterVolume * 0.92;

      for (let i = 0; i < chunk; i++) {
        let drumSample = 0;
        for (let d = this.drumVoices.length - 1; d >= 0; d--) {
          const dv = this.drumVoices[d];
          drumSample += this.stepDrumVoice(dv, dt);
          if (!dv.active) this.drumVoices.splice(d, 1);
        }
        const ds = drumSample * drumVol;
        if (Math.abs(ds) > drumPeak) drumPeak = Math.abs(ds);

        const outL = Math.tanh((this.hwBufL[i] + ds * drumGainL) * gain);
        const outR = Math.tanh((this.hwBufR[i] + ds * drumGainR) * gain);
        const mono = (outL + outR) * 0.5;
        if (Math.abs(mono) > masterPeak) masterPeak = Math.abs(mono);

        const idx = offset + i;
        if ((idx & 1) === 0) {
          this.scope[this.scopeWritePos] = mono;
          this.scopeWritePos = (this.scopeWritePos + 1) & 255;
        }

        out[idx * 2] = Math.max(-32767, Math.min(32767, Math.round(outL * 32767)));
        out[idx * 2 + 1] = Math.max(-32767, Math.min(32767, Math.round(outR * 32767)));
      }

      if (this.playing) {
        this.sampleInStep += chunk;
        if (this.sampleInStep >= this.stepFrameCount) {
          this.sampleInStep = 0;
          this.stepTriggered = false;
          const pat = this.song.patterns[this.getEffectivePatternIndex()];
          const totalSteps = pat?.steps ?? 16;
          this.currentStep++;
          if (this.currentStep >= totalSteps) {
            this.currentStep = 0;
            if (this.mode === "song" && this.song.order.length > 0) {
              this.orderIndex++;
              if (this.orderIndex >= this.song.order.length) {
                this.orderIndex = 0;
                wrappedEnd = true;
                if (stopAtSongEnd) this.playing = false;
              }
            } else {
              wrappedEnd = true;
              if (stopAtSongEnd) this.playing = false;
            }
          }
        }
      }

      offset += chunk;
    }

    // Update per-channel VU telemetry
    for (let ch = 0; ch < 3; ch++) {
      const target = this.hwGates[ch].active
        ? Math.min(1, this.hwGates[ch].level * 1.1)
        : this.hwGates[ch].level;
      this.channelLevels[ch] =
        target > this.channelLevels[ch] ? target : this.channelLevels[ch] * 0.86;
    }
    const drumTarget = Math.min(1, Math.max(drumPeak * 1.4, this.hwDrumActivity));
    this.channelLevels[3] =
      drumTarget > this.channelLevels[3] ? drumTarget : this.channelLevels[3] * 0.84;
    this.hwDrumActivity *= 0.82;

    const targetM = Math.min(1, masterPeak * 1.25);
    this.masterLevel = targetM > this.masterLevel ? targetM : this.masterLevel * 0.86;

    return wrappedEnd;
  }

  private renderDspBlock(out: Int16Array, frames: number, stopAtSongEnd: boolean): boolean {
    const dt = 1 / SAMPLE_RATE;
    const chPeaks = [0, 0, 0, 0];
    let masterPeak = 0;
    let wrappedEnd = false;

    for (let i = 0; i < frames; i++) {
      if (this.playing) {
        if (!this.stepTriggered) {
          this.triggerStep(this.currentStep);
          this.stepTriggered = true;
        }
        if (this.tripletIndex < this.tripletAttacks.length) this.triggerTriplets();
        this.sampleInStep++;
        if (this.sampleInStep >= this.stepFrameCount) {
          this.sampleInStep = 0;
          this.stepTriggered = false;
          const pat = this.song.patterns[this.getEffectivePatternIndex()];
          const totalSteps = pat?.steps ?? 16;
          this.currentStep++;
          if (this.currentStep >= totalSteps) {
            this.currentStep = 0;
            if (this.mode === "song" && this.song.order.length > 0) {
              this.orderIndex++;
              if (this.orderIndex >= this.song.order.length) {
                this.orderIndex = 0;
                wrappedEnd = true;
                if (stopAtSongEnd) {
                  this.playing = false;
                }
              }
            } else {
              wrappedEnd = true;
              if (stopAtSongEnd) {
                this.playing = false;
              }
            }
          }
        }
      }

      const chMix = [0, 0, 0, 0];

      for (let ch = 0; ch < 3; ch++) {
        const v = this.channelVoices[ch];
        if (v && v.active) {
          chMix[ch] += this.stepMelodicVoice(v, dt);
          if (!v.active) this.channelVoices[ch] = null;
        }
      }

      for (let p = this.previewVoices.length - 1; p >= 0; p--) {
        const pv = this.previewVoices[p];
        const s = this.stepMelodicVoice(pv, dt);
        chMix[pv.channelId] += s;
        if (!pv.active) {
          this.previewVoices.splice(p, 1);
        }
      }

      for (let d = this.drumVoices.length - 1; d >= 0; d--) {
        const dv = this.drumVoices[d];
        chMix[3] += this.stepDrumVoice(dv, dt);
        if (!dv.active) {
          this.drumVoices.splice(d, 1);
        }
      }

      let left = 0;
      let right = 0;
      for (let ch = 0; ch < 4; ch++) {
        const cfg = this.song.channels[ch];
        const val = chMix[ch] * cfg.volume;
        const absVal = Math.abs(val);
        if (absVal > chPeaks[ch]) chPeaks[ch] = absVal;

        const panAngle = ((cfg.pan + 1) * Math.PI) / 4;
        left += val * Math.cos(panAngle);
        right += val * Math.sin(panAngle);
      }

      const gain = this.masterVolume * 0.92;
      const outL = Math.tanh(left * gain);
      const outR = Math.tanh(right * gain);
      const mono = (outL + outR) * 0.5;
      const absMono = Math.abs(mono);
      if (absMono > masterPeak) masterPeak = absMono;

      if ((i & 1) === 0) {
        this.scope[this.scopeWritePos] = mono;
        this.scopeWritePos = (this.scopeWritePos + 1) & 255;
      }

      out[i * 2] = Math.max(-32767, Math.min(32767, Math.round(outL * 32767)));
      out[i * 2 + 1] = Math.max(-32767, Math.min(32767, Math.round(outR * 32767)));
    }

    for (let ch = 0; ch < 4; ch++) {
      const target = Math.min(1, chPeaks[ch] * 1.45);
      this.channelLevels[ch] =
        target > this.channelLevels[ch] ? target : this.channelLevels[ch] * 0.84;
    }
    const targetM = Math.min(1, masterPeak * 1.2);
    this.masterLevel = targetM > this.masterLevel ? targetM : this.masterLevel * 0.86;

    return wrappedEnd;
  }

  public getScopeSamples(count = 128): Float32Array {
    const ordered = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      ordered[i] = this.scope[(this.scopeWritePos + i) & 255];
    }
    let trigger = 0;
    for (let i = 1; i < 256 - count; i++) {
      if (ordered[i - 1] <= 0 && ordered[i] > 0) {
        trigger = i;
        break;
      }
    }
    return ordered.subarray(trigger, trigger + count);
  }
}
