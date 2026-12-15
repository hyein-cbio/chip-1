import type { Key } from "tui";
import { MAC_OPTION_DEGREE_MAP, resolveRelativeDegreePitch, SHIFT_DEGREE_MAP } from "../model/notation.ts";
import { clamp, midiToName } from "../model/theory.ts";
import type { Note } from "../model/types.ts";
import { announcePitchRelation, type AppState, getActivePattern, setStatus, syncCursorRowToPitch } from "./state.ts";

export function readDegreeKey(key: Key): { degree: number; accidental: -1 | 0 | 1 } | null {
  if (key.name !== "char" || key.ctrl) return null;
  const ch = key.text;
  if (/^[1-7]$/.test(ch)) return { degree: Number(ch), accidental: key.alt ? -1 : key.shift ? 1 : 0 };
  if (MAC_OPTION_DEGREE_MAP[ch] !== undefined) return { degree: MAC_OPTION_DEGREE_MAP[ch], accidental: -1 };
  if (SHIFT_DEGREE_MAP[ch] !== undefined) return { degree: SHIFT_DEGREE_MAP[ch], accidental: 1 };
  return null;
}

export function leaveRepitch(state: AppState, announce = false): void {
  state.repitch = null;
  if (state.inputMode !== "repitch") return;
  state.inputMode = "pen";
  state.penRelation = "auto";
  if (announce) setStatus(state, state.messages.status.pitchReady, "info");
}

/** A pattern or channel switch (or replacement of its note list) ends the pass. */
export function currentRepitch(state: AppState): AppState["repitch"] {
  const pass = state.repitch;
  if (state.inputMode === "repitch" && pass && pass.pattern === getActivePattern(state) &&
    pass.channel === state.activeChannel && pass.notes === pass.pattern.notes[pass.channel] && pass.notes.length) {
    return pass;
  }
  leaveRepitch(state);
  return null;
}

function orderedNotes(notes: readonly Note[]): Note[] {
  // Don't reorder the source array when a pitch changes, including at shared onsets.
  return [...notes].sort((a, b) => a.step - b.step);
}

function focusNote(state: AppState, notes: readonly Note[], index: number): void {
  const pass = state.repitch;
  if (!pass || !notes.length) return;
  pass.index = index;
  const note = notes[Math.min(index, notes.length - 1)];
  state.cursorStep = note.step;
  state.penRefMidi = note.pitch;
  syncCursorRowToPitch(state, note.pitch);
}

function announceNote(state: AppState, notes: readonly Note[], index: number): void {
  setStatus(state, state.messages.status.repitchReady(index + 1, notes.length, midiToName(notes[index].pitch)), "info");
}

export function toggleRepitch(state: AppState): void {
  state.tripletSelection = null;
  if (state.inputMode === "repitch") {
    leaveRepitch(state, true);
    return;
  }
  const status = state.messages.status;
  const channel = state.activeChannel;
  if (channel === 3) {
    setStatus(state, status.repitchDrums, "warn");
    return;
  }
  const pattern = getActivePattern(state);
  const notes = orderedNotes(pattern.notes[channel]);
  if (notes.length === 0) {
    setStatus(state, status.repitchEmpty(`P${state.activePattern + 1}`), "warn");
    return;
  }
  const selected = state.scoreSelection;
  const index = selected?.pattern === pattern && selected.channel === channel
    ? Math.max(0, notes.indexOf(selected.note)) : 0;
  state.inputMode = "repitch";
  state.repitch = { channel, pattern, notes: pattern.notes[channel], index };
  state.noteDrag = null;
  state.scoreSelection = null;
  state.rhythmRestAnchor = null;
  state.lastWrittenStep = null;
  state.lastWrittenPitch = null;
  state.penRelation = "auto";
  focusNote(state, notes, index);
  announceNote(state, notes, index);
}

/** Keep Undo/Redo inside the pass only when the restored snapshot keeps the same rhythm. */
export function restoreRepitchPosition(state: AppState, pass: AppState["repitch"], redo: boolean): void {
  if (!pass || pass.channel !== state.activeChannel) return;
  const pattern = getActivePattern(state);
  if (pattern.id !== pass.pattern.id || pattern.name !== pass.pattern.name) return;
  const notes = orderedNotes(pattern.notes[pass.channel]);
  const previous = orderedNotes(pass.notes);
  if (notes.length !== previous.length || notes.some((note, i) =>
    note.step !== previous[i].step || note.length !== previous[i].length || note.velocity !== previous[i].velocity,
  )) return;
  const changed = notes.findIndex((note, i) => note.pitch !== previous[i].pitch);
  if (changed < 0) return;
  state.inputMode = "repitch";
  state.repitch = { ...pass, pattern, notes: pattern.notes[pass.channel] };
  focusNote(state, notes, changed + Number(redo));
}

export function selectRepitchNote(state: AppState, step: number, pitch?: number): void {
  const pass = currentRepitch(state);
  if (!pass) return;
  const notes = orderedNotes(pass.notes);
  const index = notes.findIndex((note) => pitch === undefined
    ? note.step === step
    : note.pitch === pitch && step >= note.step && step < note.step + note.length,
  );
  if (index < 0) return;
  focusNote(state, notes, index);
  announceNote(state, notes, index);
}

export function handleRepitchKey(state: AppState, key: Key): boolean {
  const pass = currentRepitch(state);
  if (!pass) return false;
  const notes = orderedNotes(pass.notes);
  const status = state.messages.status;
  const nav = key.name === "home" ? 0 : key.name === "end" ? notes.length - 1
    : key.name === "left" || key.name === "backspace" ? pass.index - 1
    : key.name === "right" ? Math.min(pass.index + 1, notes.length) : null;
  if (nav !== null) {
    if (key.name === "right" && nav >= notes.length) return true;
    const index = clamp(nav, 0, notes.length - 1);
    focusNote(state, notes, index);
    announceNote(state, notes, index);
    return true;
  }

  const direction = key.name === "up" || key.text === "w" ? "up"
    : key.name === "down" || key.text === "x" ? "down"
    : key.text === "=" || key.text === "e" ? "same" : null;
  if (direction && !key.ctrl && !key.alt && !key.shift) {
    state.penRelation = state.penRelation === direction ? "auto" : direction;
    announcePitchRelation(state);
    return true;
  }

  const degree = readDegreeKey(key);
  if (!degree) return true; // Never fall through to note insertion, erasure or duration commands.
  const note = notes[pass.index];
  if (!note) {
    setStatus(state, status.repitchAtEnd, "info");
    return true;
  }
  // Anchor the first edit to the original register; later edits follow the preceding note.
  const pitch = resolveRelativeDegreePitch(
    degree.degree, degree.accidental, notes[pass.index - 1]?.pitch ?? note.pitch, state.penOctave,
    state.penRelation, state.song.rootNote, state.song.scale, state.pitchModes[state.activeChannel],
  );
  if (pitch === null) return true;
  if (note.pitch !== pitch) {
    state.undo.push(state.song);
    note.pitch = pitch;
  }
  state.synth.triggerPreview(state.activeChannel, pitch, note.length);
  state.penRelation = "auto";
  const next = pass.index + 1;
  focusNote(state, notes, next);
  setStatus(state, next === notes.length ? status.repitchDone(midiToName(pitch))
    : status.repitchChanged(midiToName(pitch), next + 1, notes.length), "ok");
  return true;
}
