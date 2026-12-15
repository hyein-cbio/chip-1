import os from "node:os";
import path from "node:path";
import type { AudioEngine } from "../audio/engine.ts";
import type { ChipSynth, PlayMode } from "../audio/synth.ts";
import type { Locale, Messages } from "../i18n/index.ts";
import type { EditReview } from "../mcp/review.ts";
import { PITCH_ARROWS, type PitchMode, type PitchRelation } from "../model/notation.ts";
import { type SongFileRevision, UndoStack } from "../model/project.ts";
import { stripUnsafeText } from "../model/songSchema.ts";
import { tripletsIn } from "../model/triplets.ts";
import { getVisiblePitches, SCALE_MAP } from "../model/theory.ts";
import {
  DRUM_LANES,
  type ChannelId,
  type ChipEngineId,
  type Note,
  type Pattern,
  type Song,
  type TripletGroup,
} from "../model/types.ts";
import type { HitRegion, PianoCell } from "./theme.ts";

export type DialogKind = "songs" | "scale" | "chip" | "mml" | "rename" | "help" | "unsaved" | "language" | "patternEdit" | "mcpReview";
export type InputMode = "pen" | "rhythm" | "repitch" | "grid";
export type UnsavedAction = "quit" | "open";

export interface NoteDrag {
  pattern: Pattern;
  channel: ChannelId;
  note: Note;
  source: PianoCell;
  moved: boolean;
  preview: Note | null;
}

export interface AppState {
  locale: Locale;
  readonly messages: Messages;
  song: Song;
  synth: ChipSynth;
  audio: AudioEngine;
  undo: UndoStack;

  inputMode: InputMode;
  activeChannel: ChannelId;
  activePattern: number;
  playMode: PlayMode;
  orderPageAnchor: number | null; // null follows the transport
  patternPageAnchor: number | null; // null follows the selected pattern

  scaleLock: boolean;
  showGhostNotes: boolean;

  cursorStep: number;
  cursorRow: number;
  scrollRow: number;
  pianoGridRows: number;
  needsRegisterCenter: boolean;
  defaultNoteLen: number;
  noteDrag: NoteDrag | null;
  swingDrag: boolean; // Only a press on the slider can start a swing adjustment.
  scoreSelection: { pattern: Pattern; channel: ChannelId; note: Note } | null;
  tripletSelection: { pattern: Pattern; channel: 0 | 1 | 2; group: TripletGroup; index: number } | null;
  tripletPrefix: boolean;
  repitch: { pattern: Pattern; channel: ChannelId; notes: Note[]; index: number } | null;

  // Handwritten relative-interval pen & rhythm-pass state
  penOctave: number; // Base octave for first note / gutter 1..7 markers
  penRefMidi: number; // Reference pitch for relative intervals
  pitchModes: Record<ChannelId, PitchMode>;
  penRelation: PitchRelation; // Next-note relation: "auto" | "up" | "down" | "same"
  rhythmNoteIndex: number; // Active global event index in Rhythm Mode
  rhythmRestAnchor: { index: number; step: number } | null; // Selection inside a rest spanning a barline
  lastWrittenStep: number | null;
  lastWrittenPitch: number | null;

  dialog: DialogKind | null;
  renameDraft: string;
  mmlDraft: string;
  mmlOriginal: string;
  savedSongFiles: string[];

  saveDir?: string;
  songFile: SongFileRevision | null;
  savedSnapshot: string;
  pendingAction: { kind: UnsavedAction; run: () => void } | null;
  pendingPatternEdit: { index: number; mode: "choose" | "reset" | "delete" } | null;
  mcpReview: (EditReview & { expandedBar: number | null; finish: (approved: boolean) => void }) | null;
  penCapacityAt: { pattern: number; step: number } | null;

  statusText: string;
  statusKind: "info" | "ok" | "warn";
  statusVersion: number;

  hitRegions: HitRegion[];
  onQuit?: () => void;
  openMmlDialog?: () => void;
  selectChip?: (id: ChipEngineId) => void;
  selectLocale?: (locale: Locale) => void;
  transposeKey?: (semitones: number) => void;
  toggleRhythmMode?: () => void;
  selectScoreToken?: (step: number, isRest: boolean, pitch?: number) => void;
  applyDuration?: (baseKey: string, dotted: boolean) => boolean;
  resizeSelectedNote?: (length: number) => boolean;
  requestQuit?: () => void;
  openSongsDialog?: () => void;
  openSong?: (song: Song, revision: SongFileRevision | null) => void;
  saveSong?: () => string | null;
}

/** A short path for the status bar: relative inside the working directory, otherwise with ~ for the home directory. */
export function displayPath(filePath: string): string {
  const relative = path.relative(process.cwd(), filePath);
  if (relative && relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative)) return relative;
  const home = os.homedir();
  return filePath.startsWith(home + path.sep) ? "~" + filePath.slice(home.length) : filePath;
}

export function isSongDirty(state: AppState): boolean {
  return JSON.stringify(state.song) !== state.savedSnapshot;
}

export function getActivePattern(state: AppState): Pattern {
  const idx = Math.max(0, Math.min(state.song.patterns.length - 1, state.activePattern));
  return state.song.patterns[idx];
}

export function currentScoreNote(state: AppState): AppState["scoreSelection"] {
  const selected = state.scoreSelection;
  return selected && selected.channel === state.activeChannel && selected.pattern === getActivePattern(state) &&
    selected.note.step === state.cursorStep && selected.pattern.notes[selected.channel].includes(selected.note) ? selected : null;
}

export function getChannelRows(state: AppState): number[] {
  if (state.activeChannel === 3) {
    return DRUM_LANES.map((d) => d.id).reverse();
  }
  // Full musical range: CH1/CH2 C1..C9 (57+ rows in Major), CH3 Bass A0..C8 (52+ rows)
  const [minMidi, maxMidi] = state.activeChannel === 2 ? [21, 108] : [24, 120];
  const { rootNote, scale } = state.song;
  const rows = getVisiblePitches(rootNote, scale, state.scaleLock, minMidi, maxMidi);
  if (!state.scaleLock || SCALE_MAP[scale].intervals.length !== 7) return rows;

  // Reveal written accidentals, including triplet slots, in diatonic scales without opening unused pitch rows.
  const pattern = getActivePattern(state);
  const pitches = new Set(rows);
  const written = [
    ...pattern.notes[state.activeChannel],
    ...tripletsIn(pattern, state.activeChannel).flatMap((group) => group.slots.filter((slot) => slot.type === "note")),
  ];
  for (const { pitch } of written) {
    if (pitch >= minMidi && pitch <= maxMidi) pitches.add(pitch);
  }
  return pitches.size === rows.length ? rows : [...pitches].sort((a, b) => b - a);
}

/**
 * Directly scrolls the Piano Roll viewport by `deltaRows`
 * (negative = up toward higher notes, positive = down toward lower notes).
 * Keeps `cursorRow` clamped inside the visible viewport without disturbing `penRefMidi`.
 */
export function scrollPianoRoll(state: AppState, deltaRows: number): boolean {
  const allRows = getChannelRows(state);
  if (allRows.length === 0) return false;
  const visibleRows = Math.max(1, state.pianoGridRows || 12);
  const maxScroll = Math.max(0, allRows.length - visibleRows);
  if (maxScroll === 0) return false;

  const prev = Math.max(0, Math.min(maxScroll, state.scrollRow));
  const next = Math.max(0, Math.min(maxScroll, prev + deltaRows));
  if (next === prev) return false;

  state.scrollRow = next;
  if (state.cursorRow < next) {
    state.cursorRow = next;
  } else if (state.cursorRow >= next + visibleRows) {
    state.cursorRow = next + visibleRows - 1;
  }
  return true;
}

/** Moves the Piano Roll cursor row to the row nearest `midi` (for smooth visual tracking in Pen Mode). */
export function syncCursorRowToPitch(state: AppState, pitch: number): void {
  const rows = getChannelRows(state);
  if (rows.length === 0) return;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const dist = Math.abs(rows[i] - pitch);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  state.cursorRow = bestIdx;
}

export function focusChannelRegister(state: AppState, visibleRows?: number): void {
  const effectiveVisible = Math.max(1, visibleRows ?? state.pianoGridRows ?? 12);
  const rows = getChannelRows(state);
  if (rows.length === 0) return;

  if (state.activeChannel === 3) {
    state.cursorRow = rows.length - 1;
    state.scrollRow = 0;
    return;
  }

  const pattern = getActivePattern(state);
  const pitches = [...pattern.notes[state.activeChannel].map(note => note.pitch),
    ...tripletsIn(pattern, state.activeChannel).flatMap(group => group.slots.flatMap(slot => slot.type === "note" ? [slot.pitch] : []))];
  let targetMidi = state.activeChannel === 2 ? 48 : state.activeChannel === 1 ? 64 : 72;
  if (pitches.length) targetMidi = Math.round(pitches.reduce((sum, pitch) => sum + pitch, 0) / pitches.length);
  state.penRefMidi = targetMidi;
  state.penOctave =
    state.activeChannel === 2 ? 2 : state.activeChannel === 1 ? 4 : 5;
  if (pitches.length) {
    const minPitch = Math.min(...pitches);
    state.penOctave = Math.max(2, Math.min(6, Math.floor((minPitch - state.song.rootNote) / 12) - 1));
  }

  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const dist = Math.abs(rows[i] - targetMidi);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  state.cursorRow = bestIdx;
  state.scrollRow = Math.max(
    0,
    Math.min(
      Math.max(0, rows.length - effectiveVisible),
      bestIdx - Math.floor(effectiveVisible / 2),
    ),
  );
  if (visibleRows === undefined && state.pianoGridRows <= 0) {
    state.needsRegisterCenter = true;
  }
}

export function pitchRelationLabel(state: AppState, relation = state.penRelation): string {
  const mode = state.pitchModes[state.activeChannel];
  const { ribbon } = state.messages;
  if (relation === "auto") return ribbon.pitchMode[mode];
  if (relation === "same") return ribbon.relation.same;
  const labels = mode === "octave" ? ribbon.octaveRelation : ribbon.relation;
  return PITCH_ARROWS[mode][relation] + " " + labels[relation];
}

export function announcePitchRelation(state: AppState): void {
  setStatus(state, state.messages.status.nextRelation(pitchRelationLabel(state)));
}

export function setStatus(
  state: AppState,
  message: string,
  kind: "info" | "ok" | "warn" = "info",
): void {
  state.statusText = stripUnsafeText(message);
  state.statusKind = kind;
  state.statusVersion++;
}
