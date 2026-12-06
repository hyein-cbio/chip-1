import { createSoundChip } from "tetorica-fm2612";
import { GameboyDirectTransport, GameboySynth } from "tetorica-fm2612/gameboysynth.js";
import { FM_PRESETS } from "tetorica-fm2612/megasynth-fm-presets.js";
import { NesApuDirectTransport, NesApuSynth } from "tetorica-fm2612/nesapusynth.js";
import { SidDirectTransport, SidSynth, type SidWaveform } from "tetorica-fm2612/sidsynth.js";
import {
  YM2413_INSTRUMENTS,
  YM2413DirectTransport,
  YM2413Synth,
} from "tetorica-fm2612/ym2413synth.js";
import {
  YM2612DirectTransport,
  type YM2612Preset,
  YM2612Synth,
} from "tetorica-fm2612/ym2612synth.js";
import type { ChannelConfig, ChannelId, ChipEngineId } from "../model/types.ts";

export const TARGET_SAMPLE_RATE = 44100;

/**
 * Real hardware frequency-divider / F-NUM silicon limits (inclusive MIDI note numbers)
 * empirically verified against every WASM sound chip core in tetorica-fm2612.
 */
export function getChipPitchRange(
  chipId: ChipEngineId,
  ch: 0 | 1 | 2,
): readonly [minMidi: number, maxMidi: number] {
  switch (chipId) {
    case "nes":
      // 11-bit timer: Pulse min A1 (33) with $4001/$4005=$08 sweep-negate, Triangle A0 (21)..G8 (115)
      return ch === 2 ? [21, 115] : [33, 127];
    case "gameboy":
      // 11-bit divider: Pulse min C2 (36), Wave RAM min C1 (24)
      return ch === 2 ? [24, 127] : [36, 127];
    case "ym2413":
      // 3-bit BLOCK + 9-bit F-NUM: max F#8 (114)
      return [0, 114];
    case "sid":
      // 16-bit frequency register: max A#7 (106)
      return [0, 106];
    case "ym2612":
      // 3-bit BLOCK + 11-bit F-NUM: max G#8 (116)
      return [0, 116];
    default:
      return [0, 127];
  }
}

/**
 * Folds an out-of-range MIDI pitch by octaves into a hardware chip's playable silicon range,
 * preserving the exact pitch class (e.g. F0 -> F2 on NES Pulse) and never throwing RangeError.
 */
export function foldMidiToChipRange(chipId: ChipEngineId, ch: 0 | 1 | 2, midi: number): number {
  const [min, max] = getChipPitchRange(chipId, ch);
  if (!Number.isFinite(midi)) return Math.max(min, Math.min(max, 60));
  let m = Math.round(midi);
  if (m < min) m += Math.ceil((min - m) / 12) * 12;
  else if (m > max) m -= Math.ceil((m - max) / 12) * 12;
  return Math.max(min, Math.min(max, m));
}

const HARD_PAN_THRESHOLD = 0.5;

function hardPan(pan: number): [left: boolean, right: boolean] {
  if (pan <= -HARD_PAN_THRESHOLD) return [true, false];
  if (pan >= HARD_PAN_THRESHOLD) return [false, true];
  return [true, true];
}

function channelLevel(velocity: number, cfg: ChannelConfig): number {
  return Math.max(0, Math.min(1, velocity * cfg.volume));
}

export interface HardwareChipDriver {
  readonly id: ChipEngineId;
  noteOn(channelId: 0 | 1 | 2, midi: number, velocity: number, cfg: ChannelConfig): void;
  noteOff(channelId: 0 | 1 | 2): void;
  setPitch(channelId: 0 | 1 | 2, midi: number): void;
  /** Returns true if hardware chip fully rendered the drum hit (false = also layer hybrid punch) */
  triggerDrum(lane: number, velocity: number, cfg: ChannelConfig): boolean;
  allNotesOff(): void;
  renderStereo(outL: Float32Array, outR: Float32Array, frames: number): void;
  describePatch(channelId: ChannelId, cfg: ChannelConfig): string;
  dispose(): void;
}

/**
 * Stateful linear resampler for chips whose native clock sample rate differs from 44100 Hz
 * (e.g. YM2413 @ 49715 Hz, YM2612 @ 53267 Hz).
 */
class ChipResampler {
  private readonly srcRate: number;
  private readonly ratio: number;
  private pos = 0;
  private bufL = new Float32Array(0);
  private bufR = new Float32Array(0);
  private bufLen = 0;

  constructor(srcRate: number) {
    this.srcRate = srcRate;
    this.ratio = srcRate / TARGET_SAMPLE_RATE;
  }

  public render(
    generate: (srcFrames: number) => { left: Float32Array; right: Float32Array },
    outL: Float32Array,
    outR: Float32Array,
    frames: number,
    gain: number,
  ): void {
    if (Math.abs(this.srcRate - TARGET_SAMPLE_RATE) < 1) {
      const { left, right } = generate(frames);
      for (let i = 0; i < frames; i++) {
        outL[i] = left[i] * gain;
        outR[i] = right[i] * gain;
      }
      return;
    }

    const neededSrc = Math.ceil(this.pos + frames * this.ratio) + 2;
    const missing = Math.max(0, neededSrc - this.bufLen);
    if (missing > 0) {
      const gen = generate(missing);
      const nextL = new Float32Array(this.bufLen + missing);
      const nextR = new Float32Array(this.bufLen + missing);
      if (this.bufLen > 0) {
        nextL.set(this.bufL.subarray(0, this.bufLen), 0);
        nextR.set(this.bufR.subarray(0, this.bufLen), 0);
      }
      nextL.set(gen.left.subarray(0, missing), this.bufLen);
      nextR.set(gen.right.subarray(0, missing), this.bufLen);
      this.bufL = nextL;
      this.bufR = nextR;
      this.bufLen += missing;
    }

    for (let i = 0; i < frames; i++) {
      const idx = Math.floor(this.pos);
      const frac = this.pos - idx;
      const i0 = Math.min(idx, this.bufLen - 1);
      const i1 = Math.min(idx + 1, this.bufLen - 1);
      outL[i] = (this.bufL[i0] + (this.bufL[i1] - this.bufL[i0]) * frac) * gain;
      outR[i] = (this.bufR[i0] + (this.bufR[i1] - this.bufR[i0]) * frac) * gain;
      this.pos += this.ratio;
    }

    const consumed = Math.floor(this.pos);
    if (consumed > 0) {
      const remain = Math.max(0, this.bufLen - consumed);
      if (remain > 0) {
        this.bufL.copyWithin(0, consumed, this.bufLen);
        this.bufR.copyWithin(0, consumed, this.bufLen);
      }
      this.bufLen = remain;
      this.pos -= consumed;
    }
  }
}

/* ============================================================================
 * 1. NES RP2A03 APU (tetorica-fm2612 / JSNES WASM)
 * ==========================================================================*/
class NesChipDriver implements HardwareChipDriver {
  public readonly id: ChipEngineId = "nes";
  private chip: any;
  private synth: NesApuSynth;
  private noiseTimer = 0;

  constructor(chip: any) {
    this.chip = chip;
    const transport = new NesApuDirectTransport(chip);
    this.synth = new NesApuSynth({ transport });
    // Classic 1983 NES RP2A03 $4001/$4005 = $08 trick (negate=true):
    // Prevents the hardware sweep unit from muting Pulse 1 & 2 when period > 1023 (G#2..A1)!
    this.synth.pulse.setVoice(0, { sweep: { enabled: false, negate: true, period: 0, shift: 0 } });
    this.synth.pulse.setVoice(1, { sweep: { enabled: false, negate: true, period: 0, shift: 0 } });
  }

  public noteOn(ch: 0 | 1 | 2, midi: number, velocity: number, cfg: ChannelConfig): void {
    const safeMidi = foldMidiToChipRange("nes", ch, midi);
    const vol = Math.max(1, Math.min(15, Math.round(velocity * cfg.volume * 15)));
    if (ch === 0 || ch === 1) {
      const envPeriod =
        cfg.style === "staccato" ? 1 : cfg.style === "pluck" ? 3 : undefined;
      this.synth.pulse.setVoice(ch, {
        duty: cfg.duty,
        volume: vol,
        ...(envPeriod !== undefined ? { envelope: { period: envPeriod, loop: false } } : {}),
      });
      this.synth.pulse.noteOn(ch, safeMidi);
    } else {
      // Hardware NES 4-bit Triangle
      this.synth.triangle.noteOn(safeMidi);
    }
  }

  public noteOff(ch: 0 | 1 | 2): void {
    if (ch === 0 || ch === 1) {
      this.synth.pulse.noteOff(ch);
    } else {
      this.synth.triangle.noteOff();
    }
  }

  public setPitch(ch: 0 | 1 | 2, midi: number): void {
    const safeMidi = foldMidiToChipRange("nes", ch, midi);
    if (ch === 0 || ch === 1) {
      this.synth.pulse.setNote(ch, safeMidi);
    } else {
      this.synth.triangle.setNote(safeMidi);
    }
  }

  public triggerDrum(lane: number, velocity: number, cfg: ChannelConfig): boolean {
    const vol = Math.max(2, Math.min(15, Math.round(velocity * cfg.volume * 15)));
    // Use real NES APU hardware LFSR Noise for Snare, Clap, Hats, Crash
    switch (lane) {
      case 1: // Snare
        this.synth.noise.setVoice({ volume: vol, period: 6, shortMode: false });
        this.synth.noise.noteOn();
        this.noiseTimer = Math.round(TARGET_SAMPLE_RATE * 0.09);
        return false; // layer tight kick/body punch
      case 2: // Clap
        this.synth.noise.setVoice({ volume: vol, period: 5, shortMode: false });
        this.synth.noise.noteOn();
        this.noiseTimer = Math.round(TARGET_SAMPLE_RATE * 0.07);
        return true;
      case 4: // Closed HiHat (7-bit metallic)
        this.synth.noise.setVoice({ volume: Math.max(2, vol - 3), period: 2, shortMode: true });
        this.synth.noise.noteOn();
        this.noiseTimer = Math.round(TARGET_SAMPLE_RATE * 0.032);
        return true;
      case 5: // Open HiHat
        this.synth.noise.setVoice({ volume: Math.max(2, vol - 3), period: 3, shortMode: true });
        this.synth.noise.noteOn();
        this.noiseTimer = Math.round(TARGET_SAMPLE_RATE * 0.14);
        return true;
      case 7: // Crash
        this.synth.noise.setVoice({ volume: Math.max(2, vol - 2), period: 4, shortMode: false });
        this.synth.noise.noteOn();
        this.noiseTimer = Math.round(TARGET_SAMPLE_RATE * 0.28);
        return true;
      default:
        // Kick, Tom, Laser use hybrid pitch-sweep synth (like NES DPCM / triangle kick tricks)
        return false;
    }
  }

  public allNotesOff(): void {
    this.synth.pulse.noteOff(0);
    this.synth.pulse.noteOff(1);
    this.synth.triangle.noteOff();
    this.synth.noise.noteOff();
    this.noiseTimer = 0;
  }

  public renderStereo(outL: Float32Array, outR: Float32Array, frames: number): void {
    if (this.noiseTimer > 0) {
      this.noiseTimer -= frames;
      if (this.noiseTimer <= 0) {
        this.noiseTimer = 0;
        this.synth.noise.noteOff();
      }
    }
    const { left, right } = this.chip.generateStereo(frames);
    const gain = 2.6;
    for (let i = 0; i < frames; i++) {
      outL[i] = left[i] * gain;
      outR[i] = right[i] * gain;
    }
  }

  public describePatch(ch: ChannelId, cfg: ChannelConfig): string {
    if (ch === 0 || ch === 1) return `2A03 ${Math.round(cfg.duty * 100)}% ${cfg.style}`;
    if (ch === 2) return `2A03 Tri`;
    return `2A03 LFSR`;
  }

  public dispose(): void {
    this.chip.dispose();
  }
}

/* ============================================================================
 * 2. Nintendo Game Boy DMG APU (tetorica-fm2612 / MAME WASM)
 * ==========================================================================*/
const GB_WAVES: Record<string, number[]> = {
  bass: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
  sub: [8, 9, 11, 12, 13, 14, 15, 15, 15, 15, 14, 13, 12, 11, 9, 8, 7, 6, 4, 3, 2, 1, 0, 0, 0, 0, 1, 2, 3, 4, 6, 7],
  pluck: [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
  grit: [15, 15, 15, 15, 12, 12, 12, 12, 9, 9, 9, 9, 6, 6, 6, 6, 3, 3, 3, 3, 0, 0, 0, 0, 6, 6, 12, 12, 15, 15, 9, 9],
};

class GameboyChipDriver implements HardwareChipDriver {
  public readonly id: ChipEngineId = "gameboy";
  private chip: any;
  private synth: GameboySynth;
  private lastWaveStyle = "";

  constructor(chip: any) {
    this.chip = chip;
    const transport = new GameboyDirectTransport(chip);
    this.synth = new GameboySynth({ transport });
    this.synth.initialize();
    this.synth.setMasterVolume(7, 7);
    // Classic Game Boy subtle stereo separation
    this.synth.setPan(0, true, true);
    this.synth.setPan(1, true, true);
    this.synth.setPan(2, true, true);
    this.synth.setPan(3, true, true);
    this.synth.wave.stopAndSetWaveform(GB_WAVES.bass);
    this.lastWaveStyle = "bass";
  }

  public noteOn(ch: 0 | 1 | 2, midi: number, velocity: number, cfg: ChannelConfig): void {
    const safeMidi = foldMidiToChipRange("gameboy", ch, midi);
    const vol = Math.max(1, Math.min(15, Math.round(velocity * cfg.volume * 15)));
    this.synth.setPan(ch, ...hardPan(cfg.pan));
    if (ch === 0 || ch === 1) {
      const envPeriod =
        cfg.style === "staccato" ? 1 : cfg.style === "pluck" ? 2 : cfg.style === "pad" ? 6 : 5;
      this.synth.pulse.setVoice(ch, {
        duty: cfg.duty,
        volume: vol,
        envelope: { direction: "down", period: envPeriod },
      });
      this.synth.pulse.noteOn(ch, safeMidi);
    } else {
      const waveKey = Object.hasOwn(GB_WAVES, cfg.style) ? cfg.style : "bass";
      if (this.lastWaveStyle !== waveKey) {
        this.synth.wave.stopAndSetWaveform(GB_WAVES[waveKey]);
        this.lastWaveStyle = waveKey;
      }
      const level = cfg.volume > 0.65 ? 1 : cfg.volume > 0.35 ? 0.5 : 0.25;
      this.synth.wave.setLevel(level);
      this.synth.wave.noteOn(safeMidi);
    }
  }

  public noteOff(ch: 0 | 1 | 2): void {
    if (ch === 0 || ch === 1) {
      this.synth.pulse.keyOff(ch);
    } else {
      this.synth.wave.keyOff();
    }
  }

  public setPitch(ch: 0 | 1 | 2, midi: number): void {
    const safeMidi = foldMidiToChipRange("gameboy", ch, midi);
    if (ch === 0 || ch === 1) {
      this.synth.pulse.setNote(ch, safeMidi);
    } else {
      this.synth.wave.setNote(safeMidi);
    }
  }

  public triggerDrum(lane: number, velocity: number, cfg: ChannelConfig): boolean {
    const vol = Math.max(2, Math.min(15, Math.round(velocity * cfg.volume * 15)));
    this.synth.setPan(3, ...hardPan(cfg.pan));
    switch (lane) {
      case 1: // Snare
        this.synth.noise.setVoice({
          volume: vol,
          envelope: { direction: "down", period: 2 },
          divisor: 2,
          shift: 3,
          width: 15,
        });
        this.synth.noise.keyOn();
        return false;
      case 2: // Clap
        this.synth.noise.setVoice({
          volume: vol,
          envelope: { direction: "down", period: 1 },
          divisor: 1,
          shift: 3,
          width: 15,
        });
        this.synth.noise.keyOn();
        return true;
      case 4: // Closed Hat
        this.synth.noise.setVoice({
          volume: Math.max(2, vol - 3),
          envelope: { direction: "down", period: 1 },
          divisor: 1,
          shift: 1,
          width: 7,
        });
        this.synth.noise.keyOn();
        return true;
      case 5: // Open Hat
        this.synth.noise.setVoice({
          volume: Math.max(2, vol - 3),
          envelope: { direction: "down", period: 3 },
          divisor: 1,
          shift: 1,
          width: 7,
        });
        this.synth.noise.keyOn();
        return true;
      case 7: // Crash
        this.synth.noise.setVoice({
          volume: Math.max(2, vol - 2),
          envelope: { direction: "down", period: 5 },
          divisor: 2,
          shift: 2,
          width: 15,
        });
        this.synth.noise.keyOn();
        return true;
      default:
        return false;
    }
  }

  public allNotesOff(): void {
    this.synth.pulse.keyOff(0);
    this.synth.pulse.keyOff(1);
    this.synth.wave.keyOff();
    this.synth.noise.keyOff();
  }

  public renderStereo(outL: Float32Array, outR: Float32Array, frames: number): void {
    const { left, right } = this.chip.generateStereo(frames);
    const gain = 2.3;
    for (let i = 0; i < frames; i++) {
      outL[i] = left[i] * gain;
      outR[i] = right[i] * gain;
    }
  }

  public describePatch(ch: ChannelId, cfg: ChannelConfig): string {
    if (ch === 0 || ch === 1) return `DMG ${Math.round(cfg.duty * 100)}% ${cfg.style}`;
    if (ch === 2) return `DMG Wave:${cfg.style}`;
    return `DMG Noise`;
  }

  public dispose(): void {
    this.synth.dispose();
    this.chip.dispose();
  }
}

/* ============================================================================
 * 3. Yamaha YM2413 OPLL FM (tetorica-fm2612 / ymfm WASM — MSX / VRC7)
 * ==========================================================================*/
const YM2413_STYLE_INST: Record<string, number> = {
  lead: 10,     // Synthesizer
  pluck: 11,    // Harpsichord
  staccato: 12, // Vibraphone
  pad: 8,       // Organ
  "arp+": 3,    // Piano
  "arp-": 15,   // Electric Guitar
  bass: 13,     // Synthesizer Bass
  sub: 14,      // Acoustic Bass
  grit: 7,      // Trumpet
};

class Ym2413ChipDriver implements HardwareChipDriver {
  public readonly id: ChipEngineId = "ym2413";
  private chip: any;
  private synth: YM2413Synth;
  private resampler: ChipResampler;
  private active = [false, false, false];

  constructor(chip: any) {
    this.chip = chip;
    const transport = new YM2413DirectTransport(chip);
    this.synth = new YM2413Synth({ transport });
    this.synth.initialize();
    this.synth.setRhythm({ enabled: true });
    this.synth.setRhythmLevels({ bassDrum: 1, snare: 2, tom: 3, hiHat: 4, cymbal: 4 });
    this.resampler = new ChipResampler(chip.sampleRate());
  }

  private instrumentFor(ch: 0 | 1 | 2, cfg: ChannelConfig): number {
    if (ch === 1 && cfg.style === "pluck") return 2; // Guitar
    if (ch === 1 && cfg.style === "lead") return 7; // Trumpet
    return Object.hasOwn(YM2413_STYLE_INST, cfg.style) ? YM2413_STYLE_INST[cfg.style] : ch === 2 ? 13 : 10;
  }

  public noteOn(ch: 0 | 1 | 2, midi: number, velocity: number, cfg: ChannelConfig): void {
    const safeMidi = foldMidiToChipRange("ym2413", ch, midi);
    if (this.active[ch]) {
      this.synth.keyOff(ch);
      this.chip.generateStereo(8); // allow hardware envelope reset for crisp attack
    }
    const inst = this.instrumentFor(ch, cfg);
    const att = Math.max(0, Math.min(14, Math.round((1 - velocity * cfg.volume) * 11)));
    this.synth.setInstrument(ch, inst, att);
    this.synth.noteOn(ch, safeMidi);
    this.active[ch] = true;
  }

  public noteOff(ch: 0 | 1 | 2): void {
    this.synth.noteOff(ch);
    this.active[ch] = false;
  }

  public setPitch(ch: 0 | 1 | 2, midi: number): void {
    this.synth.setNote(ch, foldMidiToChipRange("ym2413", ch, midi));
  }

  public triggerDrum(lane: number, velocity: number, cfg: ChannelConfig): boolean {
    const att = Math.max(0, Math.min(14, Math.round((1 - velocity * cfg.volume) * 10)));
    const fire = (drum: "bassDrum" | "snare" | "tom" | "hiHat" | "cymbal") => {
      this.synth.setRhythmLevel(drum, att);
      this.synth.setRhythm({ enabled: true, [drum]: false });
      this.chip.generateStereo(4);
      this.synth.setRhythm({ enabled: true, [drum]: true });
    };
    switch (lane) {
      case 0:
        fire("bassDrum");
        return true;
      case 1:
        fire("snare");
        return true;
      case 3:
        fire("tom");
        return true;
      case 4:
        fire("hiHat");
        return true;
      case 5:
      case 7:
        fire("cymbal");
        return true;
      default:
        return false; // Clap/Laser use hybrid synth
    }
  }

  public allNotesOff(): void {
    this.synth.allNotesOff();
    this.synth.setRhythm({
      enabled: true,
      bassDrum: false,
      snare: false,
      tom: false,
      hiHat: false,
      cymbal: false,
    });
    this.active = [false, false, false];
  }

  public renderStereo(outL: Float32Array, outR: Float32Array, frames: number): void {
    this.resampler.render(
      (n) => this.chip.generateStereo(n),
      outL,
      outR,
      frames,
      3.5,
    );
  }

  public describePatch(ch: ChannelId, cfg: ChannelConfig): string {
    if (ch === 3) return "OPLL Rhythm";
    const inst = this.instrumentFor(ch as 0 | 1 | 2, cfg);
    const name = YM2413_INSTRUMENTS[inst] ?? "FM";
    return `FM ${name.replace("Synthesizer", "Synth").slice(0, 10)}`;
  }

  public dispose(): void {
    this.chip.dispose();
  }
}

/* ============================================================================
 * 4. Commodore 64 MOS 6581 SID (tetorica-fm2612 / chips-m6581 WASM)
 * ==========================================================================*/
class SidChipDriver implements HardwareChipDriver {
  public readonly id: ChipEngineId = "sid";
  private chip: any;
  private synth: SidSynth;
  private active = [false, false, false];

  constructor(chip: any) {
    this.chip = chip;
    const transport = new SidDirectTransport(chip);
    this.synth = new SidSynth({ transport });
    this.synth.initialize();
    // Route CH1 (harmony) & CH2 (bass) through the iconic 6581 analog resonant Lowpass Filter!
    this.synth.setFilter({
      mode: "lowpass",
      cutoff: 1250,
      resonance: 7,
      routing: 0b110, // Voices 1 & 2 filtered, Voice 0 bright lead
      volume: 15,
    });
  }

  private sidWave(ch: 0 | 1 | 2, cfg: ChannelConfig): SidWaveform {
    if (ch === 2) {
      if (cfg.style === "sub") return "triangle";
      if (cfg.style === "grit") return "saw+pulse";
      return "saw";
    }
    if (cfg.style === "pad") return "triangle+pulse";
    if (cfg.style === "pluck") return "saw";
    return "pulse";
  }

  public noteOn(ch: 0 | 1 | 2, midi: number, velocity: number, cfg: ChannelConfig): void {
    if (this.active[ch]) {
      this.synth.keyOff(ch);
      this.chip.render(8);
    }
    const pw = Math.round(cfg.duty * 4095);
    const adsr =
      cfg.style === "staccato"
        ? { attack: 0, decay: 4, sustain: 2, release: 3 }
        : cfg.style === "pluck"
          ? { attack: 0, decay: 6, sustain: 4, release: 4 }
          : cfg.style === "pad"
            ? { attack: 5, decay: 6, sustain: 12, release: 7 }
            : { attack: 0, decay: 5, sustain: 11, release: 4 };

    this.synth.setVoice(ch, {
      waveform: this.sidWave(ch, cfg),
      pulseWidth: pw,
      ...adsr,
      sustain: Math.round(adsr.sustain * channelLevel(velocity, cfg)),
    });
    this.synth.noteOn(ch, foldMidiToChipRange("sid", ch, midi));
    this.active[ch] = true;
  }

  public noteOff(ch: 0 | 1 | 2): void {
    this.synth.noteOff(ch);
    this.active[ch] = false;
  }

  public setPitch(ch: 0 | 1 | 2, midi: number): void {
    this.synth.setNote(ch, foldMidiToChipRange("sid", ch, midi));
  }

  public triggerDrum(): boolean {
    // Keep all 3 SID voices dedicated to rich 3-part polyphony; layer crisp 8-bit drums on top
    return false;
  }

  public allNotesOff(): void {
    this.synth.allNotesOff();
    this.active = [false, false, false];
  }

  public renderStereo(outL: Float32Array, outR: Float32Array, frames: number): void {
    const mono: Float32Array = this.chip.render(frames);
    const gain = 1.45;
    for (let i = 0; i < frames; i++) {
      const s = mono[i] * gain;
      outL[i] = s;
      outR[i] = s;
    }
  }

  public describePatch(ch: ChannelId, cfg: ChannelConfig): string {
    if (ch === 3) return "SID+8bitKit";
    const w = this.sidWave(ch as 0 | 1 | 2, cfg);
    return `SID ${w}`;
  }

  public dispose(): void {
    this.synth.dispose();
    this.chip.dispose();
  }
}

/* ============================================================================
 * 5. Sega Genesis / Mega Drive YM2612 4-Op FM (tetorica-fm2612 / ymfm WASM)
 * ==========================================================================*/
const YM2612_CARRIERS: readonly (readonly number[])[] = [
  [3],
  [3],
  [3],
  [3],
  [1, 3],
  [1, 2, 3],
  [1, 2, 3],
  [0, 1, 2, 3],
];

function ym2612Preset(key: keyof typeof FM_PRESETS): YM2612Preset {
  const preset = FM_PRESETS[key] ?? FM_PRESETS["fm-lead"];
  const [op1, op2, op3, op4] = preset.operators;
  return { algorithm: preset.algorithm, feedback: preset.feedback, operators: [op1, op2, op3, op4] };
}

const YM2612_PRESET_MAP: Record<string, keyof typeof FM_PRESETS> = {
  lead: "fm-lead",
  pluck: "fm-pluck",
  staccato: "fm-bell",
  pad: "four-op-pad",
  "arp+": "fm-electric-piano",
  "arp-": "four-op-brass",
  bass: "fm-bass",
  sub: "two-op-organ",
  grit: "four-op-brass",
};

class Ym2612ChipDriver implements HardwareChipDriver {
  public readonly id: ChipEngineId = "ym2612";
  private chip: any;
  private synth: YM2612Synth;
  private resampler: ChipResampler;
  private active = [false, false, false];
  private loadedPreset = ["", "", ""];

  constructor(chip: any) {
    this.chip = chip;
    const transport = new YM2612DirectTransport(chip);
    this.synth = new YM2612Synth({ transport });
    this.resampler = new ChipResampler(chip.sampleRate());
  }

  private presetNameFor(ch: 0 | 1 | 2, cfg: ChannelConfig): keyof typeof FM_PRESETS {
    if (ch === 1 && cfg.style === "pluck") return "fm-electric-piano";
    if (ch === 1 && cfg.style === "staccato") return "two-op-bell";
    return Object.hasOwn(YM2612_PRESET_MAP, cfg.style)
      ? YM2612_PRESET_MAP[cfg.style]
      : ch === 2
        ? "fm-bass"
        : "fm-lead";
  }

  private applyLevelAndPan(ch: 0 | 1 | 2, preset: YM2612Preset, level: number, pan: number): void {
    const attenuation = Math.round((-20 * Math.log10(Math.max(0.01, level))) / 0.75);
    for (const op of YM2612_CARRIERS[preset.algorithm ?? 0] ?? [3]) {
      const baseTl = preset.operators?.[op]?.tl ?? 0;
      if (baseTl >= 127) continue;
      this.synth.setOperator(ch, op, { tl: Math.min(127, baseTl + attenuation) });
    }
    const [left, right] = hardPan(pan);
    this.synth.setPan(ch, left, right, preset.ams, preset.pms);
  }

  public noteOn(ch: 0 | 1 | 2, midi: number, velocity: number, cfg: ChannelConfig): void {
    const presetKey = this.presetNameFor(ch, cfg);
    if (this.active[ch]) {
      this.synth.keyOff(ch);
      this.chip.generateStereo(8);
    }
    const preset = ym2612Preset(presetKey);
    if (this.loadedPreset[ch] !== presetKey) {
      this.synth.setPreset(ch, preset);
      this.loadedPreset[ch] = presetKey;
    }
    this.applyLevelAndPan(ch, preset, channelLevel(velocity, cfg), cfg.pan);
    this.synth.noteOn(ch, foldMidiToChipRange("ym2612", ch, midi));
    this.active[ch] = true;
  }

  public noteOff(ch: 0 | 1 | 2): void {
    this.synth.noteOff(ch);
    this.active[ch] = false;
  }

  public setPitch(ch: 0 | 1 | 2, midi: number): void {
    this.synth.setNote(ch, foldMidiToChipRange("ym2612", ch, midi));
  }

  public triggerDrum(lane: number): boolean {
    if (lane === 6) {
      // Real Genesis FM Laser on spare CH4!
      this.synth.keyOff(4);
      this.chip.generateStereo(4);
      this.synth.setPreset(4, ym2612Preset("laser"));
      this.synth.noteOn(4, 60);
      return true;
    }
    return false;
  }

  public allNotesOff(): void {
    for (let c = 0; c < 6; c++) {
      this.synth.noteOff(c);
    }
    this.active = [false, false, false];
  }

  public renderStereo(outL: Float32Array, outR: Float32Array, frames: number): void {
    this.resampler.render(
      (n) => this.chip.generateStereo(n),
      outL,
      outR,
      frames,
      2.1,
    );
  }

  public describePatch(ch: ChannelId, cfg: ChannelConfig): string {
    if (ch === 3) return "MD FM+Kit";
    const key = this.presetNameFor(ch as 0 | 1 | 2, cfg);
    return key.replace("four-op-", "4op ").replace("two-op-", "2op ").replace("fm-", "FM ").slice(0, 12);
  }

  public dispose(): void {
    this.chip.dispose();
  }
}

/* ============================================================================
 * Factory: initializes real WASM sound chip cores on demand
 * ==========================================================================*/
export async function createHardwareChipDriver(
  id: ChipEngineId,
): Promise<HardwareChipDriver | null> {
  if (id === "dsp") return null;

  switch (id) {
    case "nes": {
      const chip = await createSoundChip("nes", { sampleRate: TARGET_SAMPLE_RATE });
      return new NesChipDriver(chip);
    }
    case "gameboy": {
      const chip = await createSoundChip("gameboy", { sampleRate: TARGET_SAMPLE_RATE });
      return new GameboyChipDriver(chip);
    }
    case "ym2413": {
      const chip = await createSoundChip("ym2413", { sampleRate: TARGET_SAMPLE_RATE });
      return new Ym2413ChipDriver(chip);
    }
    case "sid": {
      const chip = await createSoundChip("sid", { sampleRate: TARGET_SAMPLE_RATE });
      return new SidChipDriver(chip);
    }
    case "ym2612": {
      const chip = await createSoundChip("ym2612", { sampleRate: TARGET_SAMPLE_RATE });
      return new Ym2612ChipDriver(chip);
    }
    default:
      return null;
  }
}
