import { createSoundChip, type WasmModuleFactory } from "tetorica-fm2612";
import { AY8910DirectTransport, AY8910Synth } from "tetorica-fm2612/ay8910synth.js";
import type { Ay8910 } from "tetorica-fm2612/ay8910.js";
import { Huc6280AudioEngine } from "tetorica-fm2612/huc6280audioengine.js";
import { HUC6280_CLOCK, Huc6280DirectTransport, Huc6280Synth } from "tetorica-fm2612/huc6280synth.js";
import { FM_PRESETS } from "tetorica-fm2612/megasynth-fm-presets.js";
import { SegaPSGDirectTransport, SegaPSGSynth } from "tetorica-fm2612/segapsgsynth.js";
import type { SegaPSG } from "tetorica-fm2612/segapsg.js";
import { YM2151DirectTransport, YM2151Synth } from "tetorica-fm2612/ym2151synth.js";
import { OPL_PRESETS, YM3812DirectTransport, YM3812Synth } from "tetorica-fm2612/ym3812synth.js";
import { YMF262DirectTransport, YMF262Synth } from "tetorica-fm2612/ymf262synth.js";
import type { ChannelConfig, ChannelId, ExpansionChipId } from "../model/types.ts";
import { channelLevel, ChipResampler, foldMidiToChipRange, hardPan, TARGET_SAMPLE_RATE, type HardwareChipDriver } from "./chipDriver.ts";

type ToneChannel = Exclude<ChannelId, 3>;
type Stereo = { left: Float32Array; right: Float32Array };
interface StereoCore {
  sampleRate(): number;
  generateStereo(frames: number): Stereo;
  dispose(): void;
}

abstract class ExpansionDriver implements HardwareChipDriver {
  readonly id: ExpansionChipId;
  private readonly core: StereoCore;
  private readonly gain: number;
  private readonly resampler: ChipResampler;
  private noiseFrames = 0;
  private noiseQueued = false;

  constructor(id: ExpansionChipId, core: StereoCore, gain: number) {
    this.id = id;
    this.core = core;
    this.gain = gain;
    this.resampler = new ChipResampler(core.sampleRate());
  }

  abstract noteOn(ch: ToneChannel, midi: number, velocity: number, cfg: ChannelConfig): void;
  abstract noteOff(ch: ToneChannel): void;
  abstract setPitch(ch: ToneChannel, midi: number): void;
  abstract describePatch(ch: ChannelId, cfg: ChannelConfig): string;

  triggerDrum(_lane: number, _velocity: number, _cfg: ChannelConfig): boolean { return false; }
  protected noiseOff(): void {}

  protected reserveNoise(): boolean {
    // The sequencer submits stacked drum hits before any audio frames are rendered.
    if (this.noiseQueued || this.noiseFrames > 0) return false;
    this.noiseQueued = true;
    return true;
  }

  protected timeNoise(seconds: number): void {
    this.noiseFrames = Math.round(seconds * TARGET_SAMPLE_RATE);
  }

  allNotesOff(): void {
    for (const ch of [0, 1, 2] as const) this.noteOff(ch);
    if (this.noiseFrames > 0) this.noiseOff();
    this.noiseFrames = 0;
    this.noiseQueued = false;
  }

  renderStereo(outL: Float32Array, outR: Float32Array, frames: number): void {
    if (frames > 0) this.noiseQueued = false;
    const generate = (n: number) => this.core.generateStereo(n);
    if (this.noiseFrames > 0 && this.noiseFrames <= frames) {
      // Native noise paths run at the target rate: stop at the exact frame, even inside a block.
      const active = this.noiseFrames;
      this.resampler.render(generate, outL, outR, active, this.gain);
      this.noiseOff();
      this.noiseFrames = 0;
      if (active < frames) {
        this.resampler.render(generate, outL.subarray(active), outR.subarray(active), frames - active, this.gain);
      }
      return;
    }
    if (this.noiseFrames > 0) this.noiseFrames -= frames;
    this.resampler.render(generate, outL, outR, frames, this.gain);
  }

  dispose(): void { this.core.dispose(); }
}

// Native noise covers snare, clap, hats and crash; the other lanes keep the CHIP-1 kit.
const NOISE_HITS = [
  null,
  { seconds: 0.075, sega: "medium", huc: 20 },
  { seconds: 0.055, sega: "medium", huc: 24 },
  null,
  { seconds: 0.027, sega: "low", huc: 31 },
  { seconds: 0.115, sega: "low", huc: 30 },
  null,
  { seconds: 0.21, sega: "low", huc: 27 },
] as const;

class SegaPsgDriver extends ExpansionDriver {
  private readonly synth: SegaPSGSynth;
  private stereo = 0xff;

  constructor(chip: SegaPSG) {
    super("segapsg", chip, 2);
    this.synth = new SegaPSGSynth({ transport: new SegaPSGDirectTransport(chip) });
    this.synth.allNotesOff();
  }

  private setPan(ch: ChannelId, pan: number): void {
    const [left, right] = hardPan(pan);
    this.stereo &= ~(0x11 << ch);
    this.stereo |= ((left ? 0x10 : 0) | (right ? 1 : 0)) << ch;
    this.synth.setStereo(this.stereo);
  }

  noteOn(ch: ToneChannel, midi: number, velocity: number, cfg: ChannelConfig): void {
    this.setPan(ch, cfg.pan);
    this.synth.tone(ch, { note: foldMidiToChipRange(this.id, ch, midi), volume: channelLevel(velocity, cfg) });
  }
  noteOff(ch: ToneChannel): void { this.synth.noteOff(ch); }
  setPitch(ch: ToneChannel, midi: number): void { this.synth.setNote(ch, foldMidiToChipRange(this.id, ch, midi)); }

  triggerDrum(lane: number, velocity: number, cfg: ChannelConfig): boolean {
    const hit = NOISE_HITS[lane];
    if (!hit) return false;
    const level = 0.65 * channelLevel(velocity, cfg);
    if (level === 0) return true;
    if (!this.reserveNoise()) return false;
    this.setPan(3, cfg.pan);
    this.synth.noise({ type: "white", rate: hit.sega, volume: level });
    this.timeNoise(hit.seconds);
    return lane !== 1; // layer the kit's snare body underneath the noise
  }
  protected noiseOff(): void { this.synth.noiseOff(); }
  describePatch(ch: ChannelId): string { return ch === 3 ? "PSG Noise+Kit" : "PSG Square"; }
}

class AyDriver extends ExpansionDriver {
  private readonly synth: AY8910Synth;
  private readonly chip: Ay8910;
  private muteMask = 0b111;
  private dc = 0;

  constructor(chip: Ay8910) {
    super("ay8910", chip, 2.6);
    this.chip = chip;
    this.synth = new AY8910Synth({ transport: new AY8910DirectTransport(chip) });
    this.synth.initialize();
    chip.setMuteMask(this.muteMask);
  }

  noteOn(ch: ToneChannel, midi: number, velocity: number, cfg: ChannelConfig): void {
    const level = channelLevel(velocity, cfg);
    if (level === 0) return this.noteOff(ch);
    const volume = Math.max(0, 15 - attenuation(level, 3));
    if (volume === 0) return this.noteOff(ch);
    this.synth.tone(ch, { note: foldMidiToChipRange(this.id, ch, midi), volume });
    this.muteMask &= ~(1 << ch);
    this.chip.setMuteMask(this.muteMask);
  }
  noteOff(ch: ToneChannel): void {
    this.synth.noteOff(ch);
    // Zero volume alone leaves the DAC's DC baseline in the WASM output.
    this.muteMask |= 1 << ch;
    this.chip.setMuteMask(this.muteMask);
    if (this.muteMask === 0b111) this.dc = 0;
  }
  setPitch(ch: ToneChannel, midi: number): void { this.synth.setNote(ch, foldMidiToChipRange(this.id, ch, midi)); }
  renderStereo(outL: Float32Array, outR: Float32Array, frames: number): void {
    super.renderStereo(outL, outR, frames);
    // AC-couple the mono DAC output (about 14 Hz) while any voice is sounding.
    if (this.muteMask === 0b111) return;
    for (let i = 0; i < frames; i++) {
      this.dc += 0.002 * (outL[i] - this.dc);
      outL[i] = outR[i] = outL[i] - this.dc;
    }
  }
  describePatch(ch: ChannelId): string { return ch === 3 ? "DSP Kit" : "AY Square"; }
}

class Huc6280Driver extends ExpansionDriver {
  private readonly synth: Huc6280Synth;
  private readonly waves: string[] = [];

  constructor(chip: Huc6280AudioEngine) {
    super("huc6280", {
      sampleRate: () => chip.sampleRate(),
      generateStereo: (n) => chip.processFrames(n),
      dispose: () => chip.dispose(),
    }, 1.6);
    this.synth = new Huc6280Synth({ transport: new Huc6280DirectTransport(chip) });
    this.synth.initialize();
  }

  private wave(ch: ToneChannel, cfg: ChannelConfig): string {
    if (cfg.style === "sub" || cfg.style === "pad") return "Sine";
    if (cfg.style === "grit" || cfg.style === "pluck") return "Saw";
    return ch === 2 ? "Triangle" : "Pulse";
  }
  private setPan(ch: number, pan: number): void {
    this.synth.setPan(ch, Math.round(15 * (1 - Math.max(0, pan))), Math.round(15 * (1 + Math.min(0, pan))));
  }
  noteOn(ch: ToneChannel, midi: number, velocity: number, cfg: ChannelConfig): void {
    const shape = this.wave(ch, cfg);
    const key = shape === "Pulse" ? `${shape}:${cfg.duty}` : shape;
    if (key !== this.waves[ch]) {
      this.synth.setWaveform(ch, Array.from({ length: 32 }, (_, i) => {
        if (shape === "Sine") return Math.round(15.5 + 15.5 * Math.sin(i * Math.PI / 16));
        if (shape === "Saw") return i;
        if (shape === "Triangle") return Math.round(31 * Math.min(i, 32 - i) / 16);
        return i < cfg.duty * 32 ? 31 : 0;
      }));
      this.waves[ch] = key;
    }
    this.setPan(ch, cfg.pan);
    const level = channelLevel(velocity, cfg);
    if (level === 0) return this.noteOff(ch);
    // The PSG volume register is logarithmic (about 1.5 dB per step).
    this.synth.setVolume(ch, Math.max(0, 31 + Math.round(20 * Math.log10(level) / 1.5)));
    this.synth.noteOn(ch, foldMidiToChipRange(this.id, ch, midi));
  }
  noteOff(ch: ToneChannel): void { this.synth.noteOff(ch); }
  setPitch(ch: ToneChannel, midi: number): void { this.synth.setNote(ch, foldMidiToChipRange(this.id, ch, midi)); }

  triggerDrum(lane: number, velocity: number, cfg: ChannelConfig): boolean {
    const hit = NOISE_HITS[lane];
    if (!hit) return false;
    const level = 0.65 * channelLevel(velocity, cfg);
    if (level === 0) return true;
    if (!this.reserveNoise()) return false;
    const noiseChannel = 4; // Physical channels 4 and 5 have noise; reserve 4 for drums.
    this.setPan(noiseChannel, cfg.pan);
    this.synth.setNoise(noiseChannel, { enabled: true, frequency: hit.huc });
    this.synth.setVolume(noiseChannel, Math.max(0, 31 + Math.round(20 * Math.log10(level) / 1.5)));
    this.synth.keyOn(noiseChannel);
    this.timeNoise(hit.seconds);
    return lane !== 1;
  }
  protected noiseOff(): void { this.synth.keyOff(4); }
  describePatch(ch: ChannelId, cfg: ChannelConfig): string {
    return ch === 3 ? "PCE Noise+Kit" : `PCE ${this.wave(ch, cfg)}`;
  }
}

function attenuation(level: number, stepDb: number): number {
  return Math.round(-20 * Math.log10(Math.max(0.00001, level)) / stepDb);
}

class OplDriver extends ExpansionDriver {
  private readonly synth: YM3812Synth | YMF262Synth;

  constructor(id: "ym3812" | "ymf262", chip: StereoCore, synth: YM3812Synth | YMF262Synth) {
    super(id, chip, 2.4);
    this.synth = synth;
    synth.initialize();
  }

  private patch(cfg: ChannelConfig) {
    switch (cfg.style) {
      case "bass": case "sub": return OPL_PRESETS.sine;
      case "pad": case "arp+": return OPL_PRESETS.organ;
      case "pluck": case "staccato": return this.id === "ymf262" ? OPL_PRESETS["four-op-bell"] : OPL_PRESETS.bell;
      default: return OPL_PRESETS.bell;
    }
  }
  noteOn(ch: ToneChannel, midi: number, velocity: number, cfg: ChannelConfig): void {
    this.synth.keyOff(ch);
    const level = channelLevel(velocity, cfg);
    if (level === 0) return;
    const patch = this.patch(cfg);
    this.synth.setPreset(ch, patch);
    const carriers = patch.fourOp ? [1, 3] : patch.algorithm === 1 ? [0, 1] : [1];
    const tlOffset = attenuation(level, 0.75);
    for (const op of carriers) {
      this.synth.setOperator(ch, op, { tl: Math.min(63, (patch.operators?.[op]?.tl ?? 0) + tlOffset) });
    }
    if (this.id === "ymf262") this.synth.setPan(ch, ...hardPan(cfg.pan));
    this.synth.noteOn(ch, foldMidiToChipRange(this.id, ch, midi));
  }
  noteOff(ch: ToneChannel): void { this.synth.noteOff(ch); }
  setPitch(ch: ToneChannel, midi: number): void { this.synth.setNote(ch, foldMidiToChipRange(this.id, ch, midi)); }
  describePatch(ch: ChannelId, cfg: ChannelConfig): string {
    if (ch === 3) return "DSP Kit";
    const patch = this.patch(cfg);
    return patch.fourOp ? "4-Op Bell" : `OPL ${patch.label}`;
  }
}

class OpmDriver extends ExpansionDriver {
  private readonly synth: YM2151Synth;

  constructor(chip: ConstructorParameters<typeof YM2151DirectTransport>[0]) {
    super("ym2151", chip, 2.1);
    // YM2151Synth resets and initializes the registers in its constructor.
    this.synth = new YM2151Synth({ transport: new YM2151DirectTransport(chip) });
  }

  private patch(cfg: ChannelConfig) {
    switch (cfg.style) {
      case "bass": return FM_PRESETS["fm-bass"];
      case "sub": return FM_PRESETS["two-op-organ"];
      case "grit": return FM_PRESETS["four-op-brass"];
      case "pluck": case "arp+": return FM_PRESETS["fm-electric-piano"];
      case "staccato": return FM_PRESETS["fm-bell"];
      case "pad": return FM_PRESETS["four-op-pad"];
      default: return FM_PRESETS["fm-lead"];
    }
  }
  noteOn(ch: ToneChannel, midi: number, velocity: number, cfg: ChannelConfig): void {
    this.synth.keyOff(ch);
    const level = channelLevel(velocity, cfg);
    if (level === 0) return;
    const { algorithm, feedback, operators } = this.patch(cfg);
    const [left, right] = hardPan(cfg.pan);
    // Scale modulators as well as carriers so softer notes also have a gentler FM timbre.
    const tlOffset = attenuation(level, 0.75);
    this.synth.setPreset(ch, {
      algorithm, feedback, pan: { left, right },
      operators: operators.map((op) => ({ ...op, tl: Math.min(127, op.tl + tlOffset) })),
    });
    this.synth.noteOn(ch, foldMidiToChipRange(this.id, ch, midi));
  }
  noteOff(ch: ToneChannel): void { this.synth.noteOff(ch); }
  setPitch(ch: ToneChannel, midi: number): void { this.synth.setNote(ch, foldMidiToChipRange(this.id, ch, midi)); }
  describePatch(ch: ChannelId, cfg: ChannelConfig): string {
    return ch === 3 ? "DSP Kit" : this.patch(cfg).label;
  }
}

export async function createExpansionChipDriver(id: ExpansionChipId): Promise<HardwareChipDriver> {
  switch (id) {
    case "segapsg": return new SegaPsgDriver(await createSoundChip(id, { sampleRate: TARGET_SAMPLE_RATE }));
    case "ay8910": return new AyDriver(await createSoundChip(id, { sampleRate: TARGET_SAMPLE_RATE }));
    case "huc6280": {
      // The dependency exposes HuC6280 as a standalone WASM engine, not as a createSoundChip ID.
      const { default: loadModule } = await import("tetorica-fm2612/generated/huc6280_wasm.js");
      return new Huc6280Driver(await Huc6280AudioEngine.create({
        moduleFactory: loadModule as WasmModuleFactory,
        clock: HUC6280_CLOCK,
        outputSampleRate: TARGET_SAMPLE_RATE,
      }));
    }
    case "ym3812": {
      const chip = await createSoundChip(id);
      return new OplDriver(id, chip, new YM3812Synth({ transport: new YM3812DirectTransport(chip) }));
    }
    case "ymf262": {
      const chip = await createSoundChip(id);
      return new OplDriver(id, chip, new YMF262Synth({ transport: new YMF262DirectTransport(chip) }));
    }
    case "ym2151": return new OpmDriver(await createSoundChip(id));
  }
}
