export type ChannelId = 0 | 1 | 2 | 3;

export type ExpansionChipId = "segapsg" | "ay8910" | "huc6280" | "ym3812" | "ymf262" | "ym2151";
export type ChipEngineId = "nes" | "gameboy" | "ym2413" | "sid" | "ym2612" | "dsp" | ExpansionChipId;

export interface ChipEngineInfo {
  id: ChipEngineId;
  name: string;
  shortName: string;
  core: string;
  license: string;
  vibe: string;
}

export const CHIP_ENGINES: readonly ChipEngineInfo[] = [
  {
    id: "nes",
    name: "NES 2A03 APU",
    shortName: "NES 2A03",
    core: "tetorica-fm2612 / JSNES WASM",
    license: "Apache-2.0 / BSD-3",
    vibe: "Classic Famicom / NES (2 Pulse + 4-bit Triangle + LFSR Noise)",
  },
  {
    id: "gameboy",
    name: "Game Boy DMG APU",
    shortName: "GB DMG",
    core: "tetorica-fm2612 / MAME WASM",
    license: "BSD-3-Clause",
    vibe: "Nintendo Game Boy (2 Pulse + 4-bit Wave RAM + Hard Stereo)",
  },
  {
    id: "ym2413",
    name: "Yamaha YM2413 OPLL",
    shortName: "YM2413 FM",
    core: "tetorica-fm2612 / ymfm WASM",
    license: "BSD-3-Clause",
    vibe: "MSX / Master System / VRC7 2-Op FM (15 ROM Voices + FM Drums)",
  },
  {
    id: "sid",
    name: "Commodore 64 SID 6581",
    shortName: "C64 SID",
    core: "tetorica-fm2612 / m6581 WASM",
    license: "zlib / BSD-3",
    vibe: "MOS 6581 3-Voice Synth + Resonant Analog Lowpass Filter",
  },
  {
    id: "ym2612",
    name: "Sega Genesis YM2612",
    shortName: "YM2612 FM",
    core: "tetorica-fm2612 / ymfm WASM",
    license: "BSD-3-Clause",
    vibe: "Mega Drive / Genesis 4-Op FM (Brass, FM Bass, Bell, E-Piano)",
  },
  {
    id: "dsp",
    name: "CHIP-1 Hybrid DSP",
    shortName: "CHIP-1 DSP",
    core: "Built-in Pure TypeScript",
    license: "AGPL-3.0-only",
    vibe: "Zero-dependency built-in 8-bit PolyBLEP & LFSR Synth",
  },
  {
    id: "segapsg",
    name: "Sega SN76489 PSG",
    shortName: "SN76489",
    core: "tetorica-fm2612 / Sega PSG WASM",
    license: "BSD-3-Clause",
    vibe: "Master System / Game Gear (3 Square + Noise)",
  },
  {
    id: "ay8910",
    name: "General Instrument AY-3-8910",
    shortName: "AY-3-8910",
    core: "tetorica-fm2612 / MAME WASM",
    license: "BSD-3-Clause",
    vibe: "ZX Spectrum 128 / MSX / CPC (3 Square)",
  },
  {
    id: "huc6280",
    name: "PC Engine HuC6280",
    shortName: "HuC6280",
    core: "tetorica-fm2612 / MAME WASM",
    license: "BSD-3-Clause",
    vibe: "PC Engine / TurboGrafx-16 (5-bit Stereo Wavetables)",
  },
  {
    id: "ym3812",
    name: "AdLib YM3812 OPL2",
    shortName: "OPL2 FM",
    core: "tetorica-fm2612 / ymfm WASM",
    license: "BSD-3-Clause",
    vibe: "AdLib / Sound Blaster (2-Op Mono FM)",
  },
  {
    id: "ymf262",
    name: "Sound Blaster 16 YMF262 OPL3",
    shortName: "OPL3 FM",
    core: "tetorica-fm2612 / ymfm WASM",
    license: "BSD-3-Clause",
    vibe: "Sound Blaster 16 (2-/4-Op Stereo FM)",
  },
  {
    id: "ym2151",
    name: "Sharp X68000 YM2151 OPM",
    shortName: "YM2151 FM",
    core: "tetorica-fm2612 / ymfm WASM",
    license: "BSD-3-Clause",
    vibe: "Sharp X68000 / Arcade (4-Op Stereo FM)",
  },
];

export const CHIP_ENGINE_MAP: Record<ChipEngineId, ChipEngineInfo> = Object.fromEntries(
  CHIP_ENGINES.map((c) => [c.id, c]),
) as Record<ChipEngineId, ChipEngineInfo>;

export function isChipEngineId(value: unknown): value is ChipEngineId {
  return typeof value === "string" && Object.hasOwn(CHIP_ENGINE_MAP, value);
}

export function chipEngineInfo(id: unknown): ChipEngineInfo {
  return isChipEngineId(id) ? CHIP_ENGINE_MAP[id] : CHIP_ENGINE_MAP.nes;
}

export const MAX_PATTERNS = 128;
export const STEPS_PER_PATTERN = 16;
export const MAX_ORDER_LENGTH = 128;

export type PulseDuty = 0.125 | 0.25 | 0.5 | 0.75;

export type MelodicStyle = "lead" | "pluck" | "staccato" | "pad" | "arp+" | "arp-";

export type BassStyle = "bass" | "sub" | "pluck" | "grit";

export type DrumStyle = "nes" | "gameboy" | "arcade";

export type ScaleId =
  | "major"
  | "minor"
  | "pentMaj"
  | "pentMin"
  | "dorian"
  | "mixolydian"
  | "harmonicMin"
  | "chromatic";

export interface ChannelConfig {
  id: ChannelId;
  name: string;
  shortName: string;
  kind: "pulse" | "triangle" | "drums";
  color: `#${string}`;
  dimColor: `#${string}`;
  volume: number; // 0..1
  pan: number; // -1..1
  muted: boolean;
  solo: boolean;
  duty: PulseDuty;
  style: MelodicStyle | BassStyle | DrumStyle;
}

export interface Note {
  step: number; // 0 .. steps-1
  pitch: number; // MIDI note (24..96) for melodic, 0..7 for drums
  length: number; // duration in steps (1..16)
  velocity: number; // 0.2..1.0
}

export type TripletSlot = { type: "rest" } | { type: "note"; pitch: number; velocity: number; tie?: boolean };

export interface TripletGroup {
  step: number;
  spanSteps: number;
  slots: [TripletSlot, TripletSlot, TripletSlot];
}

export interface Pattern {
  id: string;
  name: string;
  steps: number; // default 16
  notes: [Note[], Note[], Note[], Note[]];
  triplets?: [TripletGroup[], TripletGroup[], TripletGroup[]];
}

export interface Song {
  version: 1 | 2;
  title: string;
  chip: ChipEngineId;
  bpm: number; // 60..240
  swing: number; // 0..0.35 (0 = straight)
  rootNote: number; // 0..11 (C..B)
  scale: ScaleId;
  channels: [ChannelConfig, ChannelConfig, ChannelConfig, ChannelConfig];
  patterns: Pattern[];
  order: number[]; // indices into patterns[]
}

export interface DrumLane {
  id: number;
  code: string;
  name: string;
  penKey: string;
  color: `#${string}`;
}

export const DRUM_LANES: readonly DrumLane[] = [
  { id: 0, code: "KCK", name: "Kick", penKey: "k", color: "#4ade80" },
  { id: 1, code: "SNR", name: "Snare", penKey: "s", color: "#fb923c" },
  { id: 2, code: "CLP", name: "Clap", penKey: "c", color: "#facc15" },
  { id: 3, code: "TOM", name: "Tom", penKey: "t", color: "#34d399" },
  { id: 4, code: "CHH", name: "HiHat", penKey: "h", color: "#22d3ee" },
  { id: 5, code: "OHH", name: "OpenH", penKey: "o", color: "#38bdf8" },
  { id: 6, code: "ZAP", name: "Laser", penKey: "l", color: "#c084fc" },
  { id: 7, code: "CRS", name: "Crash", penKey: "x", color: "#f472b6" },
];

export const PULSE_DUTIES: readonly PulseDuty[] = [0.125, 0.25, 0.5, 0.75];
export const MELODIC_STYLES: readonly MelodicStyle[] = ["lead", "pluck", "staccato", "pad", "arp+", "arp-"];
export const BASS_STYLES: readonly BassStyle[] = ["bass", "sub", "pluck", "grit"];
export const DRUM_STYLES: readonly DrumStyle[] = ["nes", "gameboy", "arcade"];

export function createDefaultChannels(): [ChannelConfig, ChannelConfig, ChannelConfig, ChannelConfig] {
  return [
    {
      id: 0,
      name: "LEAD",
      shortName: "CH1",
      kind: "pulse",
      color: "#38bdf8",
      dimColor: "#1e4b66",
      volume: 0.78,
      pan: -0.18,
      muted: false,
      solo: false,
      duty: 0.5,
      style: "lead",
    },
    {
      id: 1,
      name: "HARMONY",
      shortName: "CH2",
      kind: "pulse",
      color: "#f472b6",
      dimColor: "#63284a",
      volume: 0.64,
      pan: 0.22,
      muted: false,
      solo: false,
      duty: 0.25,
      style: "pluck",
    },
    {
      id: 2,
      name: "BASS",
      shortName: "CH3",
      kind: "triangle",
      color: "#fbbf24",
      dimColor: "#694d12",
      volume: 0.88,
      pan: 0,
      muted: false,
      solo: false,
      duty: 0.5,
      style: "bass",
    },
    {
      id: 3,
      name: "DRUMS",
      shortName: "CH4",
      kind: "drums",
      color: "#4ade80",
      dimColor: "#1d5c35",
      volume: 0.82,
      pan: 0,
      muted: false,
      solo: false,
      duty: 0.5,
      style: "nes",
    },
  ];
}

export function createEmptyPattern(index: number, name?: string, steps = 16): Pattern {
  return {
    id: `P${index + 1}`,
    name: name ?? `Pattern ${index + 1}`,
    steps,
    notes: [[], [], [], []],
  };
}

export function cloneSong(song: Song): Song {
  return structuredClone(song);
}
