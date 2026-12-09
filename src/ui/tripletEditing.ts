import type { Key } from "tui";
import { resolveRelativeDegreePitch } from "../model/notation.ts";
import { findGlobalEventIndex } from "../model/rhythmPass.ts";
import { midiToName } from "../model/theory.ts";
import { changeTripletSlot, setTriplets, TripletError, tripletsIn, validateTriplet, validateTripletOverlaps } from "../model/triplets.ts";
import { cloneSong, type Song, type TripletGroup } from "../model/types.ts";
import { leaveRepitch, readDegreeKey } from "./pitchEntry.ts";
import { getActivePattern, setStatus, syncCursorRowToPitch, type AppState } from "./state.ts";

/** Stage edits that can change adjacency or move sustained notes before touching the live song. */
export function canEditTripletSong(state: AppState, change: (draft: Song) => void): boolean {
  if (!state.song.patterns.some(pattern => pattern.triplets)) return true;
  const draft = cloneSong(state.song);
  change(draft);
  try { validateTripletOverlaps(draft); return true; }
  catch (err) {
    if (!(err instanceof TripletError)) throw err;
    setStatus(state, state.messages.status.tripletRejected(err.message), "warn");
    return false;
  }
}

export function currentTriplet(state: AppState): AppState["tripletSelection"] {
  const selected = state.tripletSelection;
  if (selected && selected.pattern === getActivePattern(state) && selected.channel === state.activeChannel &&
      tripletsIn(selected.pattern, selected.channel).includes(selected.group)) return selected;
  return state.tripletSelection = null;
}

export function selectTripletSlot(state: AppState, group: TripletGroup, index: number): void {
  const channel = state.activeChannel;
  if (channel === 3) return;
  if (state.inputMode === "repitch") leaveRepitch(state);
  const pattern = getActivePattern(state);
  state.tripletSelection = { pattern, channel, group, index };
  state.scoreSelection = null;
  state.rhythmRestAnchor = null;
  state.cursorStep = Math.floor(group.step + index * group.spanSteps / 3);
  if (state.inputMode === "rhythm") state.rhythmNoteIndex = findGlobalEventIndex(state.song, channel, state.activePattern, group.step);
  const slot = group.slots[index];
  if (slot.type === "note") {
    state.penRefMidi = slot.pitch;
    syncCursorRowToPitch(state, slot.pitch);
  }
  const { status } = state.messages;
  setStatus(state, status.tripletSlot(index + 1, slot.type === "rest" ? status.rest : midiToName(slot.pitch)), "info");
}

export function handleTripletKey(state: AppState, key: Key): boolean {
  const selected = currentTriplet(state);
  if (!selected || key.ctrl) return false;
  if (key.name === "escape") {
    state.tripletSelection = null;
    return true;
  }
  const { group, index, channel, pattern } = selected;
  const slot = group.slots[index];
  const next = structuredClone(group);
  const { status } = state.messages;
  const tieKey = key.name === "char" && !key.alt && key.text === "&";
  const degree = tieKey ? null : readDegreeKey(key);
  if (!key.alt && (key.name === "left" || key.name === "right")) {
    const delta = key.name === "left" ? -1 : 1;
    if (!key.shift) {
      selectTripletSlot(state, group, Math.max(0, Math.min(2, index + delta)));
      return true;
    }
    next.step += delta;
  } else if (degree) {
    const reference = slot.type === "note" ? slot : group.slots.slice(0, index).findLast(item => item.type === "note")
      ?? group.slots.slice(index + 1).find(item => item.type === "note");
    const pitch = resolveRelativeDegreePitch(degree.degree, degree.accidental, reference?.pitch ?? state.penRefMidi,
      state.penOctave, "auto", state.song.rootNote, state.song.scale);
    if (pitch === null) return true;
    changeTripletSlot(next, index, { type: "note", pitch, velocity: slot.type === "note" ? slot.velocity : 0.88 });
  } else if (key.name === "char" && !key.alt && key.text === "0") {
    changeTripletSlot(next, index, { type: "rest" });
  } else if (tieKey) {
    const edited = next.slots[index];
    if (edited.type !== "note") {
      setStatus(state, status.tripletTieInvalid, "warn");
      return true;
    }
    if (edited.tie) delete edited.tie;
    else {
      const previous = next.slots[index - 1];
      if (previous?.type !== "note" || previous.pitch !== edited.pitch) {
        setStatus(state, status.tripletTieInvalid, "warn");
        return true;
      }
      edited.tie = true;
    }
  } else if (key.name === "delete") {
    state.undo.push(state.song);
    setTriplets(pattern, channel, tripletsIn(pattern, channel).filter(item => item !== group));
    state.tripletSelection = null;
    state.rhythmNoteIndex = Math.max(0, findGlobalEventIndex(state.song, channel, state.activePattern, state.cursorStep));
    state.synth.setSong(state.song);
    setStatus(state, status.tripletRemoved, "ok");
    return true;
  } else return false;

  const groups = tripletsIn(pattern, channel).map(item => item === group ? next : item);
  try {
    validateTriplet(next, pattern.steps);
    if (next.step !== group.step) {
      const draft = cloneSong(state.song);
      setTriplets(draft.patterns[state.activePattern], channel, [...groups]);
      validateTripletOverlaps(draft);
    }
  } catch (err) {
    if (!(err instanceof TripletError)) throw err;
    setStatus(state, status.tripletRejected(err.message), "warn");
    return true;
  }
  state.undo.push(state.song);
  setTriplets(pattern, channel, groups);
  state.synth.setSong(state.song);
  selectTripletSlot(state, next, index);
  const updated = next.slots[index];
  if (degree && updated.type === "note") state.synth.triggerPreview(channel, updated.pitch, next.spanSteps / 3);
  return true;
}
