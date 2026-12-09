import type { ScaleId } from "./types.ts";

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export interface ScaleDef {
  id: ScaleId;
  name: string;
  vibe: string;
  intervals: readonly number[];
}

export const SCALES: readonly ScaleDef[] = [
  { id: "major", name: "Major", vibe: "Bright Adventure", intervals: [0, 2, 4, 5, 7, 9, 11] },
  { id: "minor", name: "Natural Minor", vibe: "Heroic / Moody", intervals: [0, 2, 3, 5, 7, 8, 10] },
  { id: "pentMaj", name: "Pentatonic Maj", vibe: "Easy & Catchy!", intervals: [0, 2, 4, 7, 9] },
  { id: "pentMin", name: "Pentatonic Min", vibe: "Arcade / Rock", intervals: [0, 3, 5, 7, 10] },
  { id: "dorian", name: "Dorian", vibe: "Retro Dungeon", intervals: [0, 2, 3, 5, 7, 9, 10] },
  { id: "mixolydian", name: "Mixolydian", vibe: "Upbeat Quest", intervals: [0, 2, 4, 5, 7, 9, 10] },
  { id: "harmonicMin", name: "Harmonic Minor", vibe: "Boss Battle!", intervals: [0, 2, 3, 5, 7, 8, 11] },
  { id: "chromatic", name: "Chromatic", vibe: "All 12 Notes", intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
];

export const SCALE_MAP: Record<ScaleId, ScaleDef> = Object.fromEntries(
  SCALES.map((s) => [s.id, s]),
) as Record<ScaleId, ScaleDef>;

/** The non-negative remainder, for pitch classes and looping positions. */
export function mod(value: number, n: number): number {
  return ((value % n) + n) % n;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToName(midi: number): string {
  const note = NOTE_NAMES[mod(midi, 12)];
  const octave = Math.floor(midi / 12) - 1;
  return `${note}${octave}`;
}

export function nameToMidi(name: string): number {
  const match = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(name.trim());
  if (!match) {
    throw new Error(`Invalid note name: ${name}`);
  }
  const baseMap: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let semi = baseMap[match[1].toUpperCase()];
  if (match[2] === "#") semi += 1;
  if (match[2] === "b") semi -= 1;
  const octave = parseInt(match[3], 10);
  return (octave + 1) * 12 + semi;
}

export function isPitchInScale(midi: number, rootNote: number, scaleId: ScaleId): boolean {
  if (scaleId === "chromatic") return true;
  const intervals = SCALE_MAP[scaleId].intervals;
  const rel = mod(midi - rootNote, 12);
  return intervals.includes(rel);
}

export function isRootPitch(midi: number, rootNote: number): boolean {
  return mod(midi - rootNote, 12) === 0;
}

/**
 * Returns sorted descending list of pitches (highest first, like a piano roll)
 * within [minMidi, maxMidi]. If scaleLock is true, only includes notes in the scale.
 */
export function getVisiblePitches(
  rootNote: number,
  scaleId: ScaleId,
  scaleLock: boolean,
  minMidi = 36,
  maxMidi = 84,
): number[] {
  const pitches: number[] = [];
  for (let m = maxMidi; m >= minMidi; m--) {
    if (!scaleLock || isPitchInScale(m, rootNote, scaleId)) {
      pitches.push(m);
    }
  }
  return pitches;
}

export function keyScaleLabel(rootNote: number, scaleId: ScaleId): string {
  const root = NOTE_NAMES[mod(rootNote, 12)];
  return `${root} ${SCALE_MAP[scaleId].name}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
