import { formatRelativeDegree, midiToRelativeDegree } from "../model/notation.ts";
import { keyScaleLabel, midiToName } from "../model/theory.ts";
import { type ChannelId, chipEngineInfo, type ScaleId, type Song } from "../model/types.ts";

export type VexDuration = "w" | "hd" | "h" | "qd" | "q" | "8d" | "8" | "16";

export interface ScoreNoteEvent {
  kind: "note" | "rest";
  /** Step index within the 16-step measure (0..15) */
  step: number;
  /** Length in 16th-note steps (1..16) */
  steps: number;
  /** VexFlow duration string (without 'r'; renderer adds 'r' when kind === 'rest') */
  duration: VexDuration;
  /** Number of augmentation dots (0 or 1) */
  dots: 0 | 1;
  /** VexFlow key strings, sorted lowest-to-highest (e.g. ["e/5"], or percussion ["f/4", "g/5/x2"]) */
  keys: string[];
  /** Raw MIDI pitches for melodic channels */
  pitches: number[];
  /** CHIP-1 relative scale degree label (e.g. "1", "4♯", "6♭") on attack notes */
  degreeLabel: string;
  /** Pitch name label (e.g. "C5", "F#5") on attack notes */
  pitchLabel: string;
  /** True when this note ties forward to the next note in the same bar or next bar */
  tieToNext: boolean;
  /** True when this note continues a tie from the previous note/bar */
  tieFromPrev: boolean;
}

export interface ScoreMeasure {
  barIndex: number; // 0-based index in song.order
  patternId: string;
  patternName: string;
  /** Per-channel events for CH0..CH3; each channel's events always sum to exactly 16 steps */
  channels: [ScoreNoteEvent[], ScoreNoteEvent[], ScoreNoteEvent[], ScoreNoteEvent[]];
}

export interface ScoreChannelMeta {
  id: ChannelId;
  name: string;
  clef: "treble" | "bass" | "percussion";
  colorDark: string;
  colorLight: string;
  hasNotes: boolean;
}

export interface QuantizedScore {
  title: string;
  chipId: string;
  chipName: string;
  bpm: number;
  keyLabel: string;
  vexKey: string;
  preferFlats: boolean;
  totalBars: number;
  barDurationSec: number;
  channels: ScoreChannelMeta[];
  measures: ScoreMeasure[];
}

const MAJOR_VEX_KEYS: readonly { key: string; flats: boolean }[] = [
  { key: "C", flats: false },
  { key: "Db", flats: true },
  { key: "D", flats: false },
  { key: "Eb", flats: true },
  { key: "E", flats: false },
  { key: "F", flats: true },
  { key: "F#", flats: false },
  { key: "G", flats: false },
  { key: "Ab", flats: true },
  { key: "A", flats: false },
  { key: "Bb", flats: true },
  { key: "B", flats: false },
];

const MINOR_VEX_KEYS: readonly { key: string; flats: boolean }[] = [
  { key: "Cm", flats: true },
  { key: "C#m", flats: false },
  { key: "Dm", flats: true },
  { key: "Ebm", flats: true },
  { key: "Em", flats: false },
  { key: "Fm", flats: true },
  { key: "F#m", flats: false },
  { key: "Gm", flats: true },
  { key: "G#m", flats: false },
  { key: "Am", flats: false },
  { key: "Bbm", flats: true },
  { key: "Bm", flats: false },
];

export function keySignatureForSong(
  rootNote: number,
  scale: ScaleId,
): { vexKey: string; preferFlats: boolean } {
  const r = Number.isFinite(rootNote) ? ((Math.round(rootNote) % 12) + 12) % 12 : 0;
  switch (scale) {
    case "minor":
    case "pentMin":
    case "harmonicMin": {
      const entry = MINOR_VEX_KEYS[r];
      return { vexKey: entry.key, preferFlats: entry.flats };
    }
    case "dorian": {
      // Relative major is 2 semitones below tonic (e.g., E Dorian -> D Major)
      const entry = MAJOR_VEX_KEYS[(r + 10) % 12];
      return { vexKey: entry.key, preferFlats: entry.flats };
    }
    case "mixolydian": {
      // Relative major is 5 semitones above tonic (e.g., G Mixolydian -> C Major)
      const entry = MAJOR_VEX_KEYS[(r + 5) % 12];
      return { vexKey: entry.key, preferFlats: entry.flats };
    }
    case "chromatic":
      return { vexKey: "C", preferFlats: false };
    case "major":
    case "pentMaj":
    default: {
      const entry = MAJOR_VEX_KEYS[r];
      return { vexKey: entry.key, preferFlats: entry.flats };
    }
  }
}

const SHARP_VEX_NAMES = ["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"] as const;
const FLAT_VEX_NAMES = ["c", "db", "d", "eb", "e", "f", "gb", "g", "ab", "a", "bb", "b"] as const;

export function midiToVexKey(midi: number, preferFlats: boolean): string {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  const name = preferFlats ? FLAT_VEX_NAMES[pc] : SHARP_VEX_NAMES[pc];
  return `${name}/${oct}`;
}

/** Standard percussion staff positions for CHIP-1's 8 drum lanes */
const DRUM_VEX_KEYS: readonly string[] = [
  "f/4",    // 0: Kick
  "c/5",    // 1: Snare
  "d/5/x2", // 2: Clap
  "a/4",    // 3: Tom
  "g/5/x2", // 4: Closed HiHat
  "g/5/x1", // 5: Open HiHat
  "e/5/d2", // 6: Laser
  "a/5/x2", // 7: Crash
];

const STEPS_TO_VEX: Record<number, { duration: VexDuration; dots: 0 | 1 }> = {
  16: { duration: "w", dots: 0 },
  12: { duration: "hd", dots: 1 },
  8: { duration: "h", dots: 0 },
  6: { duration: "qd", dots: 1 },
  4: { duration: "q", dots: 0 },
  3: { duration: "8d", dots: 1 },
  2: { duration: "8", dots: 0 },
  1: { duration: "16", dots: 0 },
};

/**
 * Checks whether a single musical note/rest of `len` sixteenth-steps starting at `pos` (0..15)
 * is cleanly readable in 4/4 time without violating beat/half-bar grouping conventions.
 */
function isCleanAtPosition(pos: number, len: number, isRest: boolean): boolean {
  if (!(len in STEPS_TO_VEX)) return false;
  if (pos + len > 16) return false;

  switch (len) {
    case 16:
      return pos === 0;
    case 12:
      return pos === 0 || (!isRest && pos === 4);
    case 8:
      return pos === 0 || pos === 8 || (!isRest && pos === 4);
    case 6:
      return isRest
        ? pos === 0 || pos === 4 || pos === 8
        : pos === 0 || pos === 2 || pos === 4 || pos === 8 || pos === 10;
    case 4:
      return isRest
        ? pos % 4 === 0
        : pos % 2 === 0; // allows clean eighth-note syncopations like [8, q, 8]
    case 3:
      return isRest
        ? pos % 4 === 0
        : pos % 4 === 0 || pos % 4 === 1;
    case 2:
      return isRest ? pos % 2 === 0 : pos % 2 === 0 || pos % 4 === 1;
    case 1:
      return true;
    default:
      return false;
  }
}

const CANDIDATE_LENS = [16, 12, 8, 6, 4, 3, 2, 1] as const;

/**
 * Decomposes an arbitrary span `(startStep, totalLen)` inside a 16-step 4/4 measure into
 * beat-aligned standard musical durations summing strictly to `totalLen`.
 */
export function splitSpanIntoDurations(
  startStep: number,
  totalLen: number,
  isRest: boolean,
): number[] {
  const out: number[] = [];
  let pos = startStep;
  let rem = totalLen;

  while (rem > 0) {
    // For rests starting off a beat boundary, finish the current beat first unless whole/half fits
    let chosen = 1;
    if (isRest && pos % 4 !== 0) {
      const toNextBeat = 4 - (pos % 4);
      const limit = Math.min(rem, toNextBeat);
      for (const d of CANDIDATE_LENS) {
        if (d <= limit && isCleanAtPosition(pos, d, true)) {
          chosen = d;
          break;
        }
      }
    } else {
      for (const d of CANDIDATE_LENS) {
        if (d <= rem && isCleanAtPosition(pos, d, isRest)) {
          chosen = d;
          break;
        }
      }
    }
    out.push(chosen);
    pos += chosen;
    rem -= chosen;
  }

  return out;
}

interface RawSpan {
  start: number; // global step across song.order
  end: number;   // exclusive global step
  pitches: number[];
}

function defaultRestKey(clef: "treble" | "bass" | "percussion"): string {
  if (clef === "bass") return "d/3";
  return "b/4";
}

function buildMelodicChannelMeasures(
  song: Song,
  chId: 0 | 1 | 2,
  clef: "treble" | "bass",
  preferFlats: boolean,
  order: number[],
): { bars: ScoreNoteEvent[][]; hasNotes: boolean } {
  const totalSteps = order.length * 16;

  // 1. Collect notes grouped by global start step (supports chords if multiple notes share a step)
  const byStart = new Map<number, { pitches: number[]; maxLen: number }>();
  for (let barIdx = 0; barIdx < order.length; barIdx++) {
    const pat = song.patterns[order[barIdx]] ?? song.patterns[0];
    if (!pat) continue;
    for (const n of pat.notes[chId]) {
      const gStart = barIdx * 16 + n.step;
      if (gStart < 0 || gStart >= totalSteps) continue;
      const existing = byStart.get(gStart);
      if (existing) {
        if (!existing.pitches.includes(n.pitch)) existing.pitches.push(n.pitch);
        existing.maxLen = Math.max(existing.maxLen, Math.max(1, n.length));
      } else {
        byStart.set(gStart, { pitches: [n.pitch], maxLen: Math.max(1, n.length) });
      }
    }
  }

  const sortedStarts = Array.from(byStart.keys()).sort((a, b) => a - b);
  const hasNotes = sortedStarts.length > 0;

  // 2. Build non-overlapping global spans (next attack cleanly truncates previous ringing note)
  const spans: RawSpan[] = [];
  for (let i = 0; i < sortedStarts.length; i++) {
    const start = sortedStarts[i];
    const entry = byStart.get(start)!;
    const nextStart = i + 1 < sortedStarts.length ? sortedStarts[i + 1] : totalSteps;
    const end = Math.min(totalSteps, nextStart, start + entry.maxLen);
    if (end <= start) continue;
    entry.pitches.sort((a, b) => a - b);
    spans.push({ start, end, pitches: entry.pitches });
  }

  // 3. Slice global spans into per-bar 16-step event arrays with exact beat-aware splitting & ties
  const bars: ScoreNoteEvent[][] = Array.from({ length: order.length }, () => []);
  const restKey = defaultRestKey(clef);

  for (let barIdx = 0; barIdx < order.length; barIdx++) {
    const barStart = barIdx * 16;
    const barEnd = barStart + 16;
    const barEvents = bars[barIdx];

    // Find all spans intersecting this bar
    const localSlices: {
      localStart: number;
      localEnd: number;
      pitches: number[];
      continuesFromPrevBar: boolean;
      continuesToNextBar: boolean;
    }[] = [];

    for (const sp of spans) {
      if (sp.end <= barStart || sp.start >= barEnd) continue;
      localSlices.push({
        localStart: Math.max(0, sp.start - barStart),
        localEnd: Math.min(16, sp.end - barStart),
        pitches: sp.pitches,
        continuesFromPrevBar: sp.start < barStart,
        continuesToNextBar: sp.end > barEnd,
      });
    }

    let cursor = 0;
    const pushRests = (from: number, to: number) => {
      if (to <= from) return;
      const lens = splitSpanIntoDurations(from, to - from, true);
      let p = from;
      for (const len of lens) {
        const meta = STEPS_TO_VEX[len];
        barEvents.push({
          kind: "rest",
          step: p,
          steps: len,
          duration: meta.duration,
          dots: meta.dots,
          keys: [restKey],
          pitches: [],
          degreeLabel: "",
          pitchLabel: "",
          tieToNext: false,
          tieFromPrev: false,
        });
        p += len;
      }
    };

    for (const sl of localSlices) {
      pushRests(cursor, sl.localStart);
      const lens = splitSpanIntoDurations(sl.localStart, sl.localEnd - sl.localStart, false);
      let p = sl.localStart;

      // Label the highest pitch in chords for clean single-line Jianpu/pitch annotation
      const topPitch = sl.pitches[sl.pitches.length - 1];
      const degInfo = midiToRelativeDegree(topPitch, song.rootNote, song.scale);
      const degText = formatRelativeDegree(degInfo.degree, degInfo.accidental);
      const pitchText = midiToName(topPitch);
      const vexKeys = sl.pitches.map((m) => midiToVexKey(m, preferFlats));

      for (let i = 0; i < lens.length; i++) {
        const len = lens[i];
        const meta = STEPS_TO_VEX[len];
        const isFirstChunk = i === 0;
        const isLastChunk = i === lens.length - 1;
        const isFreshAttack = isFirstChunk && !sl.continuesFromPrevBar;

        barEvents.push({
          kind: "note",
          step: p,
          steps: len,
          duration: meta.duration,
          dots: meta.dots,
          keys: vexKeys,
          pitches: sl.pitches,
          degreeLabel: isFreshAttack ? degText : "",
          pitchLabel: isFreshAttack ? pitchText : "",
          tieFromPrev: isFirstChunk ? sl.continuesFromPrevBar : true,
          tieToNext: isLastChunk ? sl.continuesToNextBar : true,
        });
        p += len;
      }
      cursor = sl.localEnd;
    }

    pushRests(cursor, 16);
  }

  return { bars, hasNotes };
}

function buildDrumChannelMeasures(
  song: Song,
  order: number[],
): { bars: ScoreNoteEvent[][]; hasNotes: boolean } {
  let hasNotes = false;
  const bars: ScoreNoteEvent[][] = [];
  const restKey = defaultRestKey("percussion");

  for (let barIdx = 0; barIdx < order.length; barIdx++) {
    const pat = song.patterns[order[barIdx]] ?? song.patterns[0];
    const barEvents: ScoreNoteEvent[] = [];
    const byStep = new Map<number, number[]>();

    if (pat) {
      for (const n of pat.notes[3]) {
        if (n.step < 0 || n.step >= 16) continue;
        hasNotes = true;
        const arr = byStep.get(n.step) ?? [];
        if (!arr.includes(n.pitch)) arr.push(n.pitch);
        byStep.set(n.step, arr);
      }
    }

    const sortedSteps = Array.from(byStep.keys()).sort((a, b) => a - b);
    let cursor = 0;

    const pushRests = (from: number, to: number) => {
      if (to <= from) return;
      const lens = splitSpanIntoDurations(from, to - from, true);
      let p = from;
      for (const len of lens) {
        const meta = STEPS_TO_VEX[len];
        barEvents.push({
          kind: "rest",
          step: p,
          steps: len,
          duration: meta.duration,
          dots: meta.dots,
          keys: [restKey],
          pitches: [],
          degreeLabel: "",
          pitchLabel: "",
          tieToNext: false,
          tieFromPrev: false,
        });
        p += len;
      }
    };

    for (let i = 0; i < sortedSteps.length; i++) {
      const step = sortedSteps[i];
      pushRests(cursor, step);

      const nextStep = i + 1 < sortedSteps.length ? sortedSteps[i + 1] : 16;
      // Keep drum hit notation crisp (up to next hit or end of current beat)
      const beatEnd = Math.min(16, (Math.floor(step / 4) + 1) * 4);
      const maxHitSpan = Math.min(nextStep - step, Math.max(1, beatEnd - step));
      const hitLen = splitSpanIntoDurations(step, maxHitSpan, false)[0] ?? 1;
      const meta = STEPS_TO_VEX[hitLen];

      const lanes = byStep.get(step)!.sort((a, b) => a - b);
      const keys = lanes.map((lane) => DRUM_VEX_KEYS[lane] ?? "c/5");
      // Deduplicate identical visual keys just in case
      const uniqueKeys = Array.from(new Set(keys));

      barEvents.push({
        kind: "note",
        step,
        steps: hitLen,
        duration: meta.duration,
        dots: meta.dots,
        keys: uniqueKeys,
        pitches: lanes,
        degreeLabel: "",
        pitchLabel: "",
        tieToNext: false,
        tieFromPrev: false,
      });
      cursor = step + hitLen;
    }

    pushRests(cursor, 16);
    bars.push(barEvents);
  }

  return { bars, hasNotes };
}

/**
 * Quantizes an entire CHIP-1 Song into a strictly valid, beat-aligned, bar-by-bar
 * VexFlow-ready score model (every measure in every channel sums to exactly 16 sixteenth-steps).
 */
export function buildQuantizedScore(song: Song): QuantizedScore {
  const order = song.order.length > 0 ? song.order : [0];
  if (order.some(index => (song.patterns[index] ?? song.patterns[0])?.triplets)) {
    throw new Error("Web Score does not yet support triplets. Export WAV or save JSON instead.");
  }
  const { vexKey, preferFlats } = keySignatureForSong(song.rootNote, song.scale);

  const ch0 = buildMelodicChannelMeasures(song, 0, "treble", preferFlats, order);
  const ch1 = buildMelodicChannelMeasures(song, 1, "treble", preferFlats, order);
  const ch2 = buildMelodicChannelMeasures(song, 2, "bass", preferFlats, order);
  const ch3 = buildDrumChannelMeasures(song, order);

  const measures: ScoreMeasure[] = order.map((patIdx, barIndex) => {
    const pat = song.patterns[patIdx] ?? song.patterns[0];
    return {
      barIndex,
      patternId: pat?.id ?? `P${patIdx + 1}`,
      patternName: pat?.name ?? "",
      channels: [ch0.bars[barIndex], ch1.bars[barIndex], ch2.bars[barIndex], ch3.bars[barIndex]],
    };
  });

  const chipInfo = chipEngineInfo(song.chip);
  const bpm = Number.isFinite(song.bpm) ? song.bpm : 120;
  const barDurationSec = (60 / Math.max(40, bpm)) * 4;

  const channels: ScoreChannelMeta[] = [
    {
      id: 0,
      name: song.channels[0]?.name ?? "LEAD",
      clef: "treble",
      colorDark: "#00f5d4",
      colorLight: "#0369a1",
      hasNotes: ch0.hasNotes,
    },
    {
      id: 1,
      name: song.channels[1]?.name ?? "HARMONY",
      clef: "treble",
      colorDark: "#f472b6",
      colorLight: "#be185d",
      hasNotes: ch1.hasNotes,
    },
    {
      id: 2,
      name: song.channels[2]?.name ?? "BASS",
      clef: "bass",
      colorDark: "#4ade80",
      colorLight: "#15803d",
      hasNotes: ch2.hasNotes,
    },
    {
      id: 3,
      name: song.channels[3]?.name ?? "DRUMS",
      clef: "percussion",
      colorDark: "#fbbf24",
      colorLight: "#b45309",
      hasNotes: ch3.hasNotes,
    },
  ];

  return {
    title: song.title,
    chipId: song.chip,
    chipName: chipInfo.name,
    bpm,
    keyLabel: keyScaleLabel(song.rootNote, song.scale),
    vexKey,
    preferFlats,
    totalBars: measures.length,
    barDurationSec,
    channels,
    measures,
  };
}
