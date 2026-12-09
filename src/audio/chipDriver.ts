import type { ChannelConfig, ChannelId, ChipEngineId } from "../model/types.ts";

export const TARGET_SAMPLE_RATE = 44100;

/**
 * Real hardware frequency-divider / F-NUM silicon limits (inclusive MIDI note numbers)
 * at the default WASM core clocks.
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
    case "segapsg":
      return [45, 127]; // clock / (32 × 1023) at the lowest tone
    case "ay8910":
    case "huc6280":
      return [21, 127]; // 12-bit dividers
    case "ym3812":
    case "ymf262":
      return [0, 114]; // 3-bit BLOCK + 10-bit F-NUM
    case "ym2151":
      return [13, 108]; // 8 octaves of KC/KF pitch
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

export function hardPan(pan: number): [left: boolean, right: boolean] {
  if (pan <= -HARD_PAN_THRESHOLD) return [true, false];
  if (pan >= HARD_PAN_THRESHOLD) return [false, true];
  return [true, true];
}

export function channelLevel(velocity: number, cfg: ChannelConfig): number {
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
export class ChipResampler {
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
