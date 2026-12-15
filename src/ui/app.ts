import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  type AppOptions,
  type Frame,
  type Key,
  paint,
  type Rect,
  split,
  text,
  truncate,
  widthOf,
} from "tui";
import { AudioEngine, type AudioBackendCandidate } from "../audio/engine.ts";
import { ChipSynth } from "../audio/synth.ts";
import { exportSongToWavWithChip } from "../audio/wav.ts";
import { exportSongToMidi } from "../export/midi.ts";
import { exportSongToWebScore } from "../export/webScore.ts";
import { DEFAULT_LOCALE, getMessages, type Locale } from "../i18n/index.ts";
import type { EditorMcpHooks } from "../mcp/editor.ts";
import { generateChannelRiff } from "../model/generator.ts";
import {
  channelToMml,
  DURATION_OPTIONS,
  durationSymbol,
  formatRelativeDegree,
  MAC_OPTION_DURATION_MAP,
  midiToRelativeDegree,
  type PitchRelation,
  defaultPitchMode,
  resolveRelativeDegreePitch,
  toggleDottedDuration,
} from "../model/notation.ts";
import { createOverworldQuest } from "../model/presets.ts";
import {
  adjustNoteLength,
  findNoteAt,
  listSavedSongs,
  saveRecoveryCopy,
  saveSongToFile,
  type SongFileRevision,
  toggleNoteInPattern,
  transposePitches,
  UndoStack,
} from "../model/project.ts";
import {
  findGlobalEventIndex,
  findPrecedingGlobalPitch,
  flattenChannelEvents,
  type GlobalEvent,
  insertRestBeforeEvent,
  rhythmEventStart,
  RhythmOverflowError,
  stampRhythmOnEvent,
} from "../model/rhythmPass.ts";
import { overlapsTriplets, setTriplets, spansOverlap, TripletError, tripletsIn } from "../model/triplets.ts";
import { clamp, keyScaleLabel, midiToName, mod } from "../model/theory.ts";
import {
  BASS_STYLES,
  CHIP_ENGINE_MAP,
  type ChannelId,
  chipEngineInfo,
  type ChipEngineId,
  cloneSong,
  createEmptyPattern,
  DRUM_LANES,
  DRUM_STYLES,
  MAX_ORDER_LENGTH,
  MAX_PATTERNS,
  MELODIC_STYLES,
  PULSE_DUTIES,
  type Song,
  STEPS_PER_PATTERN,
} from "../model/types.ts";
import {
  changeTempo,
  selectChannel,
  selectPattern,
  toggleChannelMix,
  toggleGhostNotes,
  togglePlayback,
  togglePlayMode,
  toggleScaleLock,
} from "./actions.ts";
import { addPattern, appendOrderPattern, drawArranger, duplicatePreviousPattern, jumpToOrderSlot, removeOrderSlot } from "./arranger.ts";
import { drawPointerButton, drawPointerSwitch } from "./controls.ts";
import { drawActiveDialog } from "./dialogs.ts";
import { drawPianoRoll, handlePianoNoteDrag } from "./pianoRoll.ts";
import {
  currentRepitch,
  handleRepitchKey,
  leaveRepitch,
  readDegreeKey,
  restoreRepitchPosition,
  selectRepitchNote,
  toggleRepitch,
} from "./pitchEntry.ts";
import { createEditorShortcuts } from "./shortcuts.ts";
import { drawSidebar } from "./sidebar.ts";
import {
  announcePitchRelation,
  pitchRelationLabel,
  type AppState,
  currentScoreNote,
  focusChannelRegister,
  getActivePattern,
  getChannelRows,
  isSongDirty,
  scrollPianoRoll,
  displayPath,
  setStatus,
  syncCursorRowToPitch,
  type UnsavedAction,
} from "./state.ts";
import { CHIP1_THEME, COLORS, hitTest, hitTestScroll } from "./theme.ts";
import { canEditTripletSong, currentTriplet, handleTripletKey } from "./tripletEditing.ts";

export interface Chip1AppConfig {
  locale?: Locale;
  initialSong?: Song;
  initialSongFile?: SongFileRevision | null;
  headlessAudio?: boolean;
  audioBackends?: readonly AudioBackendCandidate[];
  exportDir?: string;
  saveDir?: string;
  onQuit?: () => void;
}

export interface Chip1Controller {
  state: AppState;
  options: AppOptions;
  initChip: () => Promise<ChipEngineId>;
  startAudio: () => void;
  requestQuit: () => void;
  dispose: () => void;
  isDirty: () => boolean;
  saveRecovery: () => string | null;
  mcp: EditorMcpHooks;
}

const DRUM_PEN_KEY_MAP: Record<string, number> = Object.fromEntries(
  DRUM_LANES.map((d) => [d.penKey.toLowerCase(), d.id]),
);

const DURATION_BY_KEY = new Map(DURATION_OPTIONS.map((d) => [d.key, d]));
const CHANNEL_KEYS = ["f1", "f2", "f3", "f4"];

function readDurationKey(key: Key): { baseKey: string; dotted: boolean } | null {
  if (key.name !== "char" || key.ctrl) return null;
  const lower = key.text.toLowerCase();
  const option = MAC_OPTION_DURATION_MAP[lower];
  if (option) return { baseKey: option, dotted: true };
  return DURATION_BY_KEY.has(lower) ? { baseKey: lower, dotted: key.alt || key.shift || key.text !== lower } : null;
}

function drawTopBar(
  frame: Frame,
  rect: Rect,
  state: AppState,
  onExportWav: () => void,
  onExportScore: () => void,
  onExportMidi: () => void,
): void {
  paint(frame, rect, { bg: COLORS.bgHeader });
  const y = rect.y;
  let x = rect.x + 1;
  const maxX = rect.x + rect.columns - 1;
  const width = (label: string) => widthOf(label, frame.cells.ambiguousWidth);
  const button = (id: string, label: string, fg: `#${string}`, bg: `#${string}`, onPress: () => void, bold = true) =>
    drawPointerButton(frame, x, y, { id: `toolbar-${id}`, label, style: { fg, bg, bold }, onPress });

  const brand = "◆ CHIP-1";
  text(frame, x, y, brand, { fg: COLORS.accentCyan, bg: COLORS.bgHeader, bold: true });
  x += width(brand) + 2;

  const languageLabel = state.locale === "ko" ? "[KO]" : "[EN]";
  if (x + languageLabel.length <= maxX) {
    x += button("language", languageLabel, COLORS.accentCyan, COLORS.bgSelected, () => { state.dialog = "language"; }) + 2;
  }

  const title = truncate(state.song.title, 18, "…", frame.cells.ambiguousWidth);
  const titleLabel = title + " ".repeat(Math.max(0, 4 - width(title)));
  x += button("rename", titleLabel, COLORS.textMain, COLORS.bgHeader, () => {
    state.renameDraft = state.song.title;
    state.dialog = "rename";
  }) + 2;

  const { playing } = state.synth.getPlaybackState();
  const playLabel = playing ? " ■ STOP " : " ▶ PLAY ";
  if (x + width(playLabel) < maxX) {
    x += button("play", playLabel, COLORS.bgDeep, playing ? COLORS.accentRed : COLORS.accentGreen,
      () => togglePlayback(state)) + 1;
  }

  const chipLabel = ` ${chipEngineInfo(state.song.chip).shortName} `;
  if (x + width(chipLabel) < maxX) {
    x += button("chip", chipLabel, COLORS.bgDeep, COLORS.accentPurple, () => { state.dialog = "chip"; }) + 2;
  }

  const bpmStr = `BPM ${state.song.bpm}`;
  if (x + bpmStr.length + 7 < maxX) {
    text(frame, x, y, bpmStr, { fg: COLORS.accentGold, bg: COLORS.bgHeader, bold: true });
    x += bpmStr.length + 1;
    for (const [label, direction] of [["[-]", -1], ["[+]", 1]] as const) {
      x += button(`tempo-${direction}`, label, COLORS.textMain, COLORS.bgSelected, () => changeTempo(state, direction), false);
    }
    x += 2;
  }

  const keyLabel = ` KEY:${keyScaleLabel(state.song.rootNote, state.song.scale)} `;
  if (x + width(keyLabel) + 13 < maxX) { // Two transpose buttons, a gap and the lock switch.
    x += button("key-down", "[-]", COLORS.accentBlue, COLORS.bgSelected, () => state.transposeKey?.(-1), false);
    x += button("scale", keyLabel, COLORS.bgDeep, COLORS.accentBlue, () => { state.dialog = "scale"; });
    x += button("key-up", "[+]", COLORS.accentBlue, COLORS.bgSelected, () => state.transposeKey?.(1), false) + 1;
    x += drawPointerSwitch(frame, x, y, {
      id: "toolbar-scale-lock", checked: state.scaleLock,
      glyphs: { switchOn: "[LOCK]", switchOff: "[CHRO]" },
      style: { fg: COLORS.bgDeep, bg: state.scaleLock ? COLORS.accentCyan : COLORS.textDim, bold: true },
      onCheckedChange: () => toggleScaleLock(state),
    }) + 1;
  }

  const rightButtons = [
    ["quit", "[×]", COLORS.accentRed, () => state.requestQuit?.()],
    ["help", "[?]", COLORS.accentGold, () => { state.dialog = "help"; }],
    ["score", "[SCORE]", COLORS.accentCyan, onExportScore],
    ["wav", "[WAV]", COLORS.accentGreen, onExportWav],
    ["songs", "[SONGS]", COLORS.accentPink, () => state.openSongsDialog?.()],
    ["midi", "[MIDI]", COLORS.accentGold, onExportMidi],
  ] as const;

  let rx = maxX;
  for (const [id, label, fg, onPress] of rightButtons) {
    rx -= width(label);
    if (rx <= x) break;
    drawPointerButton(frame, rx, y, { id: `toolbar-${id}`, label, style: { fg, bg: COLORS.bgHeader, bold: true }, onPress });
    rx -= 1;
  }
}

function drawFooter(frame: Frame, rect: Rect, state: AppState): void {
  paint(frame, rect, { bg: COLORS.bgHeader });
  const y = rect.y;
  const statusColor =
    state.statusKind === "ok"
      ? COLORS.accentGreen
      : state.statusKind === "warn"
        ? COLORS.accentRed
        : COLORS.accentCyan;

  const ambiguousWidth = frame.cells.ambiguousWidth;
  const statusPart = ` ${state.statusText} `;
  text(
    frame,
    rect.x,
    y,
    truncate(statusPart, rect.columns, "…", ambiguousWidth),
    { fg: statusColor, bg: COLORS.bgHeader, bold: state.statusKind !== "info" },
    rect,
  );

  const hints = state.messages.footer[state.inputMode];
  const hx = rect.x + rect.columns - widthOf(hints, ambiguousWidth) - 1;
  if (hx > rect.x + widthOf(statusPart, ambiguousWidth) + 1) {
    text(frame, hx, y, hints, { fg: COLORS.textMuted, bg: COLORS.bgHeader }, rect);
  }
}

function cycleChannelStyle(state: AppState): void {
  const ch = state.song.channels[state.activeChannel];
  state.undo.push(state.song);
  if (ch.kind === "pulse") {
    const idx = MELODIC_STYLES.indexOf(ch.style as (typeof MELODIC_STYLES)[number]);
    ch.style = MELODIC_STYLES[(idx + 1) % MELODIC_STYLES.length];
  } else if (ch.kind === "triangle") {
    const idx = BASS_STYLES.indexOf(ch.style as (typeof BASS_STYLES)[number]);
    ch.style = BASS_STYLES[(idx + 1) % BASS_STYLES.length];
  } else {
    const idx = DRUM_STYLES.indexOf(ch.style as (typeof DRUM_STYLES)[number]);
    ch.style = DRUM_STYLES[(idx + 1) % DRUM_STYLES.length];
  }
  const rows = getChannelRows(state);
  const pitch = rows[state.cursorRow];
  if (pitch !== undefined) {
    state.synth.triggerPreview(state.activeChannel, pitch, state.defaultNoteLen);
  }
  const patch = state.synth.describeChannelPatch(state.activeChannel);
  setStatus(state, state.messages.status.patchChanged(ch.name, patch), "ok");
}

function cycleChannelDuty(state: AppState): void {
  const ch = state.song.channels[state.activeChannel];
  if (ch.kind !== "pulse") {
    setStatus(state, state.messages.status.dutyMelodicOnly, "info");
    return;
  }
  state.undo.push(state.song);
  const idx = PULSE_DUTIES.indexOf(ch.duty);
  ch.duty = PULSE_DUTIES[(idx + 1) % PULSE_DUTIES.length];
  const rows = getChannelRows(state);
  const pitch = rows[state.cursorRow];
  if (pitch !== undefined) {
    state.synth.triggerPreview(state.activeChannel, pitch, state.defaultNoteLen);
  }
  setStatus(state, state.messages.status.dutyChanged(ch.name, Math.round(ch.duty * 1000) / 10), "ok");
}

function transposeActiveChannel(state: AppState, semitones: number): void {
  const channel = state.activeChannel;
  if (channel === 3) return;
  const pattern = getActivePattern(state);
  if (!pattern.notes[channel].length && !tripletsIn(pattern, channel).length) return;
  const before = cloneSong(state.song);
  if (!transposePitches([pattern], [channel], semitones)) {
    setStatus(state, state.messages.status.transposeOutOfRange, "warn");
    return;
  }
  state.undo.push(before);
  state.synth.setSong(state.song);
  state.penRefMidi = clamp(state.penRefMidi + semitones, 24, 96);
  const delta = semitones > 0 ? `+${semitones}` : `${semitones}`;
  setStatus(state, state.messages.status.channelTransposed(state.song.channels[channel].name, delta), "ok");
}

/** Finds the pitch of the most recent note strictly before `(activePattern, beforeStep)` across bars. */
function findPrecedingPitch(state: AppState, beforeStep: number): number | null {
  return findPrecedingGlobalPitch(
    state.song,
    state.activeChannel,
    state.activePattern,
    beforeStep,
  );
}

/**
 * Writes a relative degree (1..7) + optional accidental (♯ +1 / ♭ -1)
 * using the active PitchRelation ("auto" | "up" | "down" | "same") against the preceding note!
 * Automatically flows into the next pattern (P1 -> P2 -> ...) when a bar fills up!
 */
function isAtPenCapacity(state: AppState): boolean {
  const guard = state.penCapacityAt;
  if (guard && guard.pattern === state.activePattern && guard.step === state.cursorStep) {
    setStatus(
      state,
      state.messages.status.penFull(MAX_PATTERNS),
      "warn",
    );
    return true;
  }
  return false;
}

function writePenRelativeDegree(
  state: AppState,
  degree: number,
  accidental: -1 | 0 | 1,
): void {
  if (isAtPenCapacity(state)) return;
  const pattern = getActivePattern(state);
  const step = state.cursorStep;
  const prevMidi = findPrecedingPitch(state, step);
  const relUsed = state.penRelation;

  const pitch = resolveRelativeDegreePitch(
    degree,
    accidental,
    prevMidi,
    state.penOctave,
    relUsed,
    state.song.rootNote,
    state.song.scale,
    state.pitchModes[state.activeChannel],
  );
  if (pitch === null) return;

  const len = Math.max(1, Math.min(state.defaultNoteLen, pattern.steps - step));
  if (overlapsTriplets(pattern, state.activeChannel, step, len)) {
    setStatus(state, state.messages.status.tripletProtected, "warn");
    return;
  }
  const list = pattern.notes[state.activeChannel];
  const missingFromOrder = !state.song.order.includes(state.activePattern);
  const orderIncomplete = missingFromOrder && state.song.order.length >= MAX_ORDER_LENGTH;
  if (missingFromOrder && !orderIncomplete && !canEditTripletSong(state, draft => { draft.order.push(state.activePattern); })) return;

  state.undo.push(state.song);

  for (let i = list.length - 1; i >= 0; i--) {
    const other = list[i];
    if (other.step >= step && other.step < step + len) {
      list.splice(i, 1);
    } else if (other.step < step && other.step + other.length > step) {
      other.length = step - other.step;
    }
  }

  list.push({
    step,
    pitch,
    length: len,
    velocity: step % 4 === 0 ? 0.92 : 0.85,
  });
  list.sort((a, b) => a.step - b.step);

  if (missingFromOrder && !orderIncomplete) state.song.order.push(state.activePattern);

  state.penRefMidi = pitch;
  state.lastWrittenStep = step;
  state.lastWrittenPitch = pitch;
  state.penRelation = "auto";
  syncCursorRowToPitch(state, pitch);

  state.synth.triggerPreview(state.activeChannel, pitch, len);

  let flowNote = "";
  if (step + len >= pattern.steps) {
    // Smoothly advance into next bar (P1 -> P2 -> ...) without overwriting!
    const nextPatIdx = state.activePattern + 1;
    if (nextPatIdx < MAX_PATTERNS) {
      while (state.song.patterns.length <= nextPatIdx) {
        state.song.patterns.push(createEmptyPattern(state.song.patterns.length));
      }
      state.activePattern = nextPatIdx;
      state.patternPageAnchor = null;
      state.synth.setActivePattern(nextPatIdx);
      state.cursorStep = 0;
      flowNote = state.messages.status.penAdvance(state.song.patterns[nextPatIdx].id);
    } else {
      state.cursorStep = step;
      state.penCapacityAt = { pattern: state.activePattern, step };
      flowNote = state.messages.status.penEnd(MAX_PATTERNS);
    }
  } else {
    state.cursorStep = step + len;
  }

  const degLabel = formatRelativeDegree(degree, accidental);
  const relBadge = relUsed === "auto" ? "" : ` (${pitchRelationLabel(state, relUsed)})`;
  setStatus(
    state,
    orderIncomplete ? state.messages.status.orderIncomplete
      : `✎ ${durationSymbol(len)}${degLabel} → ${midiToName(pitch)}${relBadge}${flowNote}`,
    orderIncomplete ? "warn" : "ok",
  );
}

/**
 * Post-edit: changes the relationship ("up" | "down" | "same") of the JUST-WRITTEN note
 * relative to its preceding note!
 * Example: wrote 5 (G5) -> 3 (E5). Press Shift+↑ (or W) -> E5 immediately becomes E6 (↗)!
 */
function reapplyRelationToLastNote(state: AppState, relation: PitchRelation): boolean {
  if (state.activeChannel === 3) return false;
  const pattern = getActivePattern(state);
  const list = pattern.notes[state.activeChannel];

  const target =
    state.lastWrittenStep !== null
      ? list.find((n) => n.step === state.lastWrittenStep)
      : list.find((n) => state.cursorStep >= n.step && state.cursorStep < n.step + n.length);

  if (!target) {
    // No note to edit -> set prefix relation for the NEXT note instead
    state.penRelation = state.penRelation === relation ? "auto" : relation;
    announcePitchRelation(state);
    return true;
  }

  const prevMidi = findPrecedingPitch(state, target.step);
  const { degree, accidental } = midiToRelativeDegree(
    target.pitch,
    state.song.rootNote,
    state.song.scale,
  );

  let nextPitch: number | null;
  if (prevMidi === null) {
    // First note in bar: shift ±1 octave for up/down
    const delta = relation === "up" ? 12 : relation === "down" ? -12 : 0;
    nextPitch = clamp(target.pitch + delta, 24, 96);
  } else {
    nextPitch = resolveRelativeDegreePitch(
      degree,
      accidental,
      prevMidi,
      state.penOctave,
      relation,
      state.song.rootNote,
      state.song.scale,
      state.pitchModes[state.activeChannel],
    );
    // If already strictly above/below and user presses up/down again, allow extra octave leap
    if (nextPitch === target.pitch && relation === "up") {
      nextPitch = clamp(target.pitch + 12, 24, 96);
    } else if (nextPitch === target.pitch && relation === "down") {
      nextPitch = clamp(target.pitch - 12, 24, 96);
    }
  }

  if (nextPitch === null) return false;
  state.undo.push(state.song);
  target.pitch = nextPitch;
  state.penRefMidi = nextPitch;
  state.lastWrittenPitch = nextPitch;
  syncCursorRowToPitch(state, nextPitch);
  state.synth.triggerPreview(state.activeChannel, nextPitch, target.length);

  setStatus(
    state,
    state.messages.status.revisedRelation(
      pitchRelationLabel(state, relation),
      formatRelativeDegree(degree, accidental),
      midiToName(nextPitch),
    ),
    "ok",
  );
  return true;
}

/** Selects duration from q/a/s/d/f (+ dotted when Option or Shift is held!) */
function applyDurationKey(state: AppState, baseKey: string, dotted: boolean): boolean {
  const opt = DURATION_BY_KEY.get(baseKey);
  if (!opt) return false;
  const steps = dotted ? opt.dottedSteps : opt.steps;
  state.defaultNoteLen = steps;
  const status = state.messages.status;
  const canDot = opt.dottedSteps !== opt.steps;
  const label = status.beatLength(durationSymbol(steps), opt.beatsLabel, dotted && canDot);
  setStatus(
    state,
    dotted && !canDot ? status.minimumDuration(label) : status.duration(status.steps(label, steps)),
    "info",
  );
  return true;
}

function tieLastPenNote(state: AppState): boolean {
  if (state.activeChannel === 3) return false;
  const pattern = getActivePattern(state);
  const list = pattern.notes[state.activeChannel];

  let target =
    state.lastWrittenStep !== null
      ? list.find((n) => n.step === state.lastWrittenStep)
      : undefined;
  if (!target) {
    target = list.find((n) => n.step + n.length === state.cursorStep);
  }
  if (!target) {
    setStatus(state, state.messages.status.tieNeedsNote, "info");
    return false;
  }

  const maxLen = pattern.steps - target.step;
  if (target.length >= maxLen) {
    setStatus(state, state.messages.status.tieAtEnd, "info");
    return true;
  }

  const nextEnd = Math.min(pattern.steps, target.step + target.length + state.defaultNoteLen);
  if (overlapsTriplets(pattern, state.activeChannel, target.step, nextEnd - target.step)) {
    setStatus(state, state.messages.status.tripletProtected, "warn");
    return true;
  }
  state.undo.push(state.song);
  for (let i = list.length - 1; i >= 0; i--) {
    const other = list[i];
    if (other !== target && other.step >= target.step + target.length && other.step < nextEnd) {
      list.splice(i, 1);
    }
  }
  target.length = nextEnd - target.step;
  state.cursorStep = nextEnd % pattern.steps;
  state.synth.triggerPreview(state.activeChannel, target.pitch, target.length);
  setStatus(
    state,
    state.messages.status.tied(midiToName(target.pitch), durationSymbol(target.length), target.length),
    "ok",
  );
  return true;
}

function erasePenBackward(state: AppState): boolean {
  const pattern = getActivePattern(state);
  const list = pattern.notes[state.activeChannel];

  if (state.activeChannel === 3) {
    const targetStep = list.some((n) => n.step === state.cursorStep)
      ? state.cursorStep
      : (state.cursorStep - 1 + pattern.steps) % pattern.steps;
    const before = list.length;
    state.undo.push(state.song);
    pattern.notes[3] = list.filter((n) => n.step !== targetStep);
    state.cursorStep = targetStep;
    const status = state.messages.status;
    setStatus(state, pattern.notes[3].length < before ? status.drumErased(targetStep + 1) : status.penRewound(targetStep + 1), "info");
    return true;
  }

  let targetIdx = -1;
  if (state.lastWrittenStep !== null) {
    targetIdx = list.findIndex((n) => n.step === state.lastWrittenStep);
  }
  if (targetIdx < 0) {
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].step <= state.cursorStep) {
        targetIdx = i;
        break;
      }
    }
  }

  if (targetIdx >= 0) {
    state.undo.push(state.song);
    const removed = list.splice(targetIdx, 1)[0];
    state.penCapacityAt = null;
    state.cursorStep = removed.step;
    state.lastWrittenStep = null;
    state.lastWrittenPitch = null;
    state.penRelation = "auto";
    setStatus(state, state.messages.status.erased(midiToName(removed.pitch), removed.step + 1), "info");
    return true;
  }

  state.cursorStep = Math.max(0, state.cursorStep - state.defaultNoteLen);
  setStatus(state, state.messages.status.penAt(state.cursorStep + 1), "info");
  return true;
}

function writePenDrumHit(state: AppState, lane: number, stackOnSameStep: boolean): void {
  const pattern = getActivePattern(state);
  const step = state.cursorStep;
  const list = pattern.notes[3];

  state.undo.push(state.song);
  const existing = list.find((n) => n.step === step && n.pitch === lane);
  if (!existing) {
    list.push({
      step,
      pitch: lane,
      length: 1,
      velocity: step % 4 === 0 ? 0.96 : 0.84,
    });
    list.sort((a, b) => a.step - b.step || a.pitch - b.pitch);
  }

  syncCursorRowToPitch(state, lane);
  state.synth.triggerPreview(3, lane, 1);

  const laneInfo = DRUM_LANES[lane] ?? DRUM_LANES[0];
  if (!stackOnSameStep) {
    state.cursorStep = (step + 1) % pattern.steps;
    setStatus(state, state.messages.status.drumPlaced(laneInfo.name, step + 1), "ok");
  } else {
    setStatus(state, state.messages.status.drumStacked(laneInfo.name, step + 1), "ok");
  }
}

export function createChip1App(config: Chip1AppConfig = {}): Chip1Controller {
  const initialSong = config.initialSong ?? createOverworldQuest();
  const synth = new ChipSynth(initialSong);
  let documentId = randomUUID();
  let frameRef: Frame | null = null;

  const audio = new AudioEngine(synth, {
    headless: config.headlessAudio ?? false,
    backends: config.audioBackends,
    onTick: () => {
      if (frameRef && synth.isActiveSound()) {
        frameRef.redraw();
      }
    },
  });

  const locale = config.locale ?? DEFAULT_LOCALE;
  const state: AppState = {
    locale,
    get messages() {
      return getMessages(this.locale);
    },
    song: initialSong,
    synth,
    audio,
    undo: new UndoStack(50),
    inputMode: "pen",
    activeChannel: 0,
    activePattern: 0,
    playMode: "pattern",
    orderPageAnchor: null,
    patternPageAnchor: null,
    scaleLock: true,
    showGhostNotes: true,
    cursorStep: 0,
    cursorRow: 4,
    scrollRow: 0,
    pianoGridRows: 0,
    needsRegisterCenter: true,
    defaultNoteLen: 2, // 반박자 (a)
    noteDrag: null,
    swingDrag: false,
    scoreSelection: null,
    tripletSelection: null,
    tripletPrefix: false,
    repitch: null,
    penOctave: 5,
    penRefMidi: 72,
    pitchModes: [defaultPitchMode(0), defaultPitchMode(1), defaultPitchMode(2), defaultPitchMode(3)],
    penRelation: "auto",
    rhythmNoteIndex: 0,
    rhythmRestAnchor: null,
    lastWrittenStep: null,
    lastWrittenPitch: null,
    dialog: null,
    renameDraft: initialSong.title,
    mmlDraft: "",
    mmlOriginal: "",
    savedSongFiles: [],
    saveDir: config.saveDir,
    songFile: config.initialSongFile ?? null,
    savedSnapshot: JSON.stringify(initialSong),
    pendingAction: null,
    pendingPatternEdit: null,
    mcpReview: null,
    penCapacityAt: null,
    statusText: getMessages(locale).status.pitchReady,
    statusKind: "info",
    statusVersion: 0,
    hitRegions: [],
    onQuit: config.onQuit,
  };

  const loadChipEngine = (id: ChipEngineId, announce: boolean): void => {
    const info = chipEngineInfo(id);
    if (announce) setStatus(state, state.messages.chipPicker.loading(info.name), "info");
    void synth
      .setChipEngine(id)
      .then((loaded) => {
        if (announce && loaded === id && state.song.chip === id) {
          const loadedInfo = CHIP_ENGINE_MAP[loaded] ?? CHIP_ENGINE_MAP.dsp;
          setStatus(state, state.messages.chipPicker.loaded(loadedInfo.name, loadedInfo.core), "ok");
        }
        frameRef?.redraw();
      })
      .catch((err) => {
        // Undo a chip the user just picked but cannot hear; a loaded song keeps the chip its author chose.
        if (announce && state.song.chip === id) state.song.chip = synth.activeChipId;
        setStatus(
          state,
          state.messages.chipPicker.failed(chipEngineInfo(synth.activeChipId).name, err instanceof Error ? err.message : String(err)),
          "warn",
        );
        frameRef?.redraw();
      });
  };

  const selectChip = (id: ChipEngineId): void => {
    if (state.song.chip !== id) {
      state.undo.push(state.song);
      state.song.chip = id;
    }
    loadChipEngine(id, true);
  };

  const applySong = (song: Song): void => {
    leaveRepitch(state);
    state.scoreSelection = null;
    state.song = song;
    state.rhythmRestAnchor = null;
    synth.setSong(song);
    state.activePattern = Math.max(0, Math.min(song.patterns.length - 1, state.activePattern));
    state.synth.setActivePattern(state.activePattern);
    state.patternPageAnchor = null;
    state.lastWrittenStep = null;
    state.penCapacityAt = null;
    if (synth.activeChipId !== song.chip) {
      loadChipEngine(song.chip, false);
    }
  };

  const undoEdit = (): boolean => {
    const prev = state.undo.undo(state.song);
    if (!prev) {
      setStatus(state, state.messages.status.nothingToUndo, "info");
      return false;
    }
    const repitch = state.repitch;
    const selected = currentScoreNote(state);
    applySong(prev);
    restoreRepitchPosition(state, repitch, false);
    restoreScoreNote(selected);
    setStatus(state, state.messages.status.undone, "info");
    return true;
  };

  const redoEdit = (): boolean => {
    const next = state.undo.redo(state.song);
    if (!next) {
      setStatus(state, state.messages.status.nothingToRedo, "info");
      return false;
    }
    const repitch = state.repitch;
    const selected = currentScoreNote(state);
    applySong(next);
    restoreRepitchPosition(state, repitch, true);
    restoreScoreNote(selected);
    setStatus(state, state.messages.status.redone, "info");
    return true;
  };

  const saveCurrentSong = (): string | null => {
    const status = state.messages.status;
    try {
      const opened = state.songFile?.filePath;
      const saved = saveSongToFile(state.song, config.saveDir, state.songFile);
      state.songFile = saved;
      state.savedSnapshot = JSON.stringify(state.song);
      // Say so when the save went to a new file, so nobody expects the opened file to have changed.
      setStatus(state, opened && opened !== saved.filePath
        ? status.savedElsewhere(displayPath(saved.filePath), path.basename(opened))
        : status.saved(displayPath(saved.filePath)), "ok");
      return saved.filePath;
    } catch (err) {
      setStatus(
        state,
        status.saveFailed(err instanceof Error ? err.message : String(err)),
        "warn",
      );
      return null;
    }
  };

  const guardUnsaved = (kind: UnsavedAction, run: () => void): void => {
    if (!isSongDirty(state)) {
      run();
      return;
    }
    state.pendingAction = { kind, run };
    state.dialog = "unsaved";
  };

  const requestQuit = (): void => {
    state.mcpReview?.finish(false);
    guardUnsaved("quit", () => state.onQuit?.());
    frameRef?.redraw();
  };

  const openSong = (song: Song, revision: SongFileRevision | null): void => {
    guardUnsaved("open", () => {
      // History belongs to the document, not to the next file opened in the editor.
      documentId = randomUUID();
      audio.stopAudition();
      state.undo.clear();
      state.song = song;
      state.songFile = revision;
      state.savedSnapshot = JSON.stringify(song);
      state.activePattern = 0;
      state.orderPageAnchor = null;
      state.patternPageAnchor = null;
      state.cursorStep = 0;
      state.lastWrittenStep = null;
      state.penCapacityAt = null;
      state.synth.setSong(song);
      state.synth.setActivePattern(0);
      state.synth.resetToStart();
      focusChannelRegister(state);
      loadChipEngine(song.chip, false);
      setStatus(state, state.messages.status.loaded(song.title), "ok");
    });
  };

  const openSongsDialog = (): void => {
    try {
      state.savedSongFiles = listSavedSongs(config.saveDir);
    } catch (err) {
      state.savedSongFiles = [];
      setStatus(state, state.messages.status.songListFailed(err instanceof Error ? err.message : String(err)), "warn");
    }
    state.dialog = "songs";
  };

  const openMmlDialog = (): void => {
    const pattern = getActivePattern(state);
    if (tripletsIn(pattern, state.activeChannel).length) {
      setStatus(state, state.messages.status.tripletMml, "warn");
      return;
    }
    state.mmlDraft = channelToMml(
      pattern.notes[state.activeChannel],
      state.activeChannel,
      pattern.steps,
    );
    state.mmlOriginal = state.mmlDraft;
    state.dialog = "mml";
  };

  let exportInProgress = false;
  const beginExport = (): boolean => {
    // A full arrangement can allocate large PCM and HTML buffers. Do not queue more exports.
    if (exportInProgress) {
      setStatus(state, state.messages.status.exportInProgress, "warn");
      return false;
    }
    exportInProgress = true;
    return true;
  };
  const finishExport = (): void => {
    exportInProgress = false;
    frameRef?.redraw();
  };

  const triggerExportWav = (): void => {
    if (!beginExport()) return;
    const chipInfo = chipEngineInfo(state.song.chip);
    setStatus(state, state.messages.status.wavRendering(chipInfo.shortName), "info");
    void exportSongToWavWithChip(state.song, {
      mode: state.playMode,
      patternIndex: state.activePattern,
      dir: config.exportDir,
    })
      .then((res) => {
        const kilobytes = Math.round(res.bytes / 1024);
        setStatus(state, state.messages.status.wavExported(
          path.basename(res.filePath), res.replaced, chipInfo.shortName, res.durationSec.toFixed(1), kilobytes), "ok");
      })
      .catch((err) => {
        setStatus(state, state.messages.status.wavFailed(err instanceof Error ? err.message : String(err)), "warn");
      })
      .finally(finishExport);
  };

  const triggerExportWebScore = (): void => {
    if (state.song.order.some(index => state.song.patterns[index]?.triplets)) {
      setStatus(state, state.messages.status.tripletScore, "warn");
      return;
    }
    if (!beginExport()) return;
    setStatus(state, state.messages.status.scoreExporting, "info");
    void exportSongToWebScore(state.song, {
      dir: config.exportDir,
      embedAudio: true,
    })
      .then((res) => {
        setStatus(state, state.messages.status.scoreExported(
          path.basename(res.filePath), res.replaced, res.bars, Math.round(res.bytes / 1024)), "ok");
      })
      .catch((err) => {
        setStatus(state, state.messages.status.scoreFailed(err instanceof Error ? err.message : String(err)), "warn");
      })
      .finally(finishExport);
  };

  const triggerExportMidi = (): void => {
    if (!beginExport()) return;
    try {
      const res = exportSongToMidi(state.song, { dir: config.exportDir });
      setStatus(state, state.messages.status.midiExported(path.basename(res.filePath), res.replaced, res.bars), "ok");
    } catch (err) {
      setStatus(state, state.messages.status.midiFailed(err instanceof Error ? err.message : String(err)), "warn");
    } finally {
      finishExport();
    }
  };

  const transposeKey = (semitones: number): void => {
    const before = cloneSong(state.song);
    if (!transposePitches(state.song.patterns, [0, 1, 2], semitones)) {
      setStatus(state, state.messages.status.transposeOutOfRange, "warn");
      return;
    }
    state.undo.push(before);
    state.song.rootNote = mod(state.song.rootNote + semitones, 12);
    state.synth.setSong(state.song);
    state.penRefMidi = clamp(state.penRefMidi + semitones, 24, 96);
    if (state.activeChannel !== 3) {
      syncCursorRowToPitch(state, state.penRefMidi);
    }
    const dir = semitones > 0 ? `+${semitones}` : `${semitones}`;
    setStatus(
      state,
      state.messages.status.transposed(dir, keyScaleLabel(state.song.rootNote, state.song.scale)),
      "ok",
    );
  };

  const currentRhythmRestAnchor = (): number | undefined => {
    const anchor = state.rhythmRestAnchor;
    return anchor && state.inputMode === "rhythm" && anchor.index === state.rhythmNoteIndex &&
      anchor.step === state.activePattern * STEPS_PER_PATTERN + state.cursorStep ? anchor.step : undefined;
  };

  const focusRhythmNote = (eventIndex: number, audition = true, restAnchor?: number): boolean => {
    state.scoreSelection = null;
    const all = flattenChannelEvents(state.song, state.activeChannel);
    if (all.length === 0) return false;
    const idx = clamp(eventIndex, 0, all.length - 1);
    const ev = all[idx];
    const start = rhythmEventStart(ev, restAnchor);
    const patIdx = Math.floor(start / STEPS_PER_PATTERN);
    const localStep = start % STEPS_PER_PATTERN;
    state.tripletSelection = null;
    state.rhythmNoteIndex = idx;
    state.rhythmRestAnchor = start > ev.globalStep ? { index: idx, step: start } : null;
    state.activePattern = patIdx;
    state.patternPageAnchor = null;
    state.synth.setActivePattern(patIdx);
    state.cursorStep = localStep;
    if (ev.kind === "note") {
      state.penRefMidi = ev.pitch;
      syncCursorRowToPitch(state, ev.pitch);
      if (audition) {
        state.synth.triggerPreview(state.activeChannel, ev.pitch, ev.length);
      }
    }
    return true;
  };

  const scoreEventIndex = (events: readonly GlobalEvent[], step: number, isRest: boolean, pitch?: number): number => {
    const at = state.activePattern * STEPS_PER_PATTERN + step;
    return events.findIndex((event) => isRest
      ? event.kind === "rest" && event.globalStep <= at && at < event.globalStep + event.length
      : event.kind === "note" && event.globalStep === at && (pitch === undefined || event.pitch === pitch));
  };

  const rhythmLabel = (event: GlobalEvent): string => event.kind === "note" ? midiToName(event.pitch) :
    event.kind === "triplet" ? state.messages.status.tripletName : state.messages.status.rest;

  const announceRhythmSelection = (events: readonly GlobalEvent[]): void => {
    const status = state.messages.status;
    const current = events[state.rhythmNoteIndex];
    const label = rhythmLabel(current);
    setStatus(state, status.rhythmReady(state.rhythmNoteIndex + 1, events.length, label), "ok");
  };

  const syncSelectedRhythmIndex = (pitch?: number): void => {
    if (state.inputMode !== "rhythm") return;
    const events = flattenChannelEvents(state.song, state.activeChannel);
    const index = scoreEventIndex(events, state.cursorStep, pitch === undefined, pitch);
    state.rhythmNoteIndex = index >= 0 ? index : Math.max(0, findGlobalEventIndex(
      state.song, state.activeChannel, state.activePattern, state.cursorStep,
    ));
    const at = state.activePattern * STEPS_PER_PATTERN + state.cursorStep;
    state.rhythmRestAnchor = pitch === undefined && index >= 0 && events[index].globalStep < at
      ? { index, step: at } : null;
  };

  // Keep editing the same note after Undo/Redo when the restored lane still has that onset.
  const restoreScoreNote = (selected: AppState["scoreSelection"]): void => {
    if (!selected) return;
    const { pattern: previous, channel, note: oldNote } = selected;
    const pattern = getActivePattern(state);
    if (pattern.id !== previous.id || pattern.name !== previous.name) return;
    const lane = pattern.notes[channel];
    const previousLane = previous.notes[channel];
    if (lane.length !== previousLane.length) return;
    const note = lane[previousLane.indexOf(oldNote)];
    if (!note || note.step !== oldNote.step || note.velocity !== oldNote.velocity) return;
    state.scoreSelection = { pattern, channel, note };
    state.penRefMidi = note.pitch;
    syncCursorRowToPitch(state, note.pitch);
    syncSelectedRhythmIndex(note.pitch);
  };

  const selectScoreToken = (step: number, isRest: boolean, pitch?: number): void => {
    state.tripletSelection = null;
    state.tripletPrefix = false;
    if (state.inputMode === "repitch") {
      if (!isRest) selectRepitchNote(state, step, pitch);
      return;
    }
    const channel = state.activeChannel;
    state.scoreSelection = null;
    if (isRest && state.inputMode === "rhythm" && channel !== 3) {
      const events = flattenChannelEvents(state.song, channel);
      const index = scoreEventIndex(events, step, true);
      if (index >= 0 && focusRhythmNote(index, false, state.activePattern * STEPS_PER_PATTERN)) announceRhythmSelection(events);
      return;
    }
    state.cursorStep = step;
    if (channel === 3 || isRest) return;
    const pattern = getActivePattern(state);
    const note = pattern.notes[channel].find(candidate => candidate.step === step && (pitch === undefined || candidate.pitch === pitch));
    if (!note) return;
    state.scoreSelection = { pattern, channel, note };
    state.lastWrittenStep = null;
    state.lastWrittenPitch = null;
    state.penRelation = "auto";
    state.penRefMidi = note.pitch;
    syncCursorRowToPitch(state, note.pitch);
    syncSelectedRhythmIndex(note.pitch);
    setStatus(state, state.messages.status.scoreNoteSelected(midiToName(note.pitch)), "info");
  };

  const resizeSelectedNote = (length: number): boolean => {
    const selected = currentScoreNote(state);
    if (!selected) return false;
    const { pattern, channel, note } = selected;
    const { status } = state.messages;
    // Only growth can introduce an overlap. Shortening an existing sustain is always safe.
    if (length > note.length) {
      if (note.step + length > pattern.steps) {
        setStatus(state, status.scoreLengthBoundary, "warn");
        return true;
      }
      if (overlapsTriplets(pattern, channel, note.step, length) || pattern.notes[channel].some(other =>
        other !== note && spansOverlap(note.step, length, other.step, other.length),
      )) {
        setStatus(state, status.scoreLengthOverlap, "warn");
        return true;
      }
    }
    if (note.length !== length) {
      state.undo.push(state.song);
      note.length = length;
    }
    syncSelectedRhythmIndex(note.pitch);
    state.synth.triggerPreview(channel, note.pitch, note.length);
    setStatus(state, status.noteLength(note.length), "ok");
    return true;
  };

  const handleSelectedNoteKey = (key: Key): boolean => {
    const selected = currentScoreNote(state);
    if (!selected || key.ctrl) return false;
    const { pattern, channel, note } = selected;
    const status = state.messages.status;
    if (key.name === "escape") {
      state.scoreSelection = null;
      setStatus(state, status.scoreNoteDeselected, "info");
      return true;
    }
    const degree = readDegreeKey(key);
    if (degree) {
      const pitch = resolveRelativeDegreePitch(degree.degree, degree.accidental, note.pitch, state.penOctave,
        state.penRelation, state.song.rootNote, state.song.scale, state.pitchModes[state.activeChannel]);
      if (pitch !== null) {
        if (pitch !== note.pitch) {
          state.undo.push(state.song);
          note.pitch = pitch;
        }
        state.penRelation = "auto";
        state.penRefMidi = pitch;
        syncCursorRowToPitch(state, pitch);
        syncSelectedRhythmIndex(pitch);
        state.synth.triggerPreview(channel, pitch, note.length);
        setStatus(state, status.scoreNoteSelected(midiToName(pitch)), "ok");
      }
      return true;
    }
    const duration = readDurationKey(key);
    if (duration) return applyScoreDuration(duration.baseKey, duration.dotted);
    if (key.name === "char" && ["0", "r", "R"].includes(key.text)) {
      if (key.alt || (key.text === "0" && key.shift)) return true;
      state.undo.push(state.song);
      pattern.notes[channel].splice(pattern.notes[channel].indexOf(note), 1);
      state.scoreSelection = null;
      syncSelectedRhythmIndex();
      setStatus(state, status.scoreNoteSilenced, "ok");
      return true;
    }
    return false;
  };

  const toggleRhythmMode = (): void => {
    state.tripletSelection = null;
    state.tripletPrefix = false;
    const status = state.messages.status;
    if (state.activeChannel === 3) {
      setStatus(state, status.drumsHint, "info");
      return;
    }
    if (state.inputMode === "rhythm") {
      state.scoreSelection = null;
      state.inputMode = "pen";
      state.rhythmRestAnchor = null;
      setStatus(state, status.pitchReady, "info");
      return;
    }
    leaveRepitch(state);
    const all = flattenChannelEvents(state.song, state.activeChannel);
    if (all.length === 0) {
      setStatus(state, status.rhythmNeedsNotes, "warn");
      return;
    }
    const barStart = state.activePattern * STEPS_PER_PATTERN;
    const barEnd = barStart + getActivePattern(state).steps;
    const selected = currentScoreNote(state);
    const selectedIndex = selected ? scoreEventIndex(all, state.cursorStep, false, selected.note.pitch) : -1;
    const startIndex = selectedIndex >= 0 ? selectedIndex : all.findIndex((event) =>
      event.globalStep < barEnd && (event.globalStep >= barStart ||
        (event.kind === "rest" && event.globalStep + event.length > barStart)),
    );
    if (startIndex < 0) {
      setStatus(state, status.rhythmPatternEmpty(`P${state.activePattern + 1}`), "warn");
      return;
    }
    state.inputMode = "rhythm";
    state.scoreSelection = null;
    focusRhythmNote(startIndex, true, barStart);
    announceRhythmSelection(all);
  };

  const stampRhythmKey = (baseKey: string, dotted: boolean, makeTriplet = false): boolean => {
    const status = state.messages.status;
    const opt = DURATION_BY_KEY.get(baseKey);
    if (!opt) return false;
    const steps = dotted ? opt.dottedSteps : opt.steps;
    const before = cloneSong(state.song);

    let res: ReturnType<typeof stampRhythmOnEvent>;
    try {
      res = stampRhythmOnEvent(state.song, state.activeChannel, state.rhythmNoteIndex, steps, currentRhythmRestAnchor(), makeTriplet);
    } catch (err) {
      if (!(err instanceof RhythmOverflowError || err instanceof TripletError)) throw err;
      setStatus(state, err instanceof TripletError ? status.tripletRejected(err.message) : status.rhythmOverflow(err.message), "warn");
      return true;
    }
    if (!res) {
      setStatus(state, status.nothingToStamp, "warn");
      return true;
    }
    state.defaultNoteLen = steps;
    state.tripletSelection = null;
    state.undo.push(before);
    state.synth.setSong(state.song);

    if (res.spannedMultiBar && state.playMode === "pattern") {
      state.playMode = "song";
      state.synth.setPlayMode("song");
    }

    if (res.stampedKind === "note") {
      state.synth.triggerPreview(state.activeChannel, res.stampedPitch, res.stampedLength);
    }

    const finished = res.appliedIndex + 1 >= res.totalEvents;
    state.rhythmRestAnchor = null;
    state.rhythmNoteIndex = res.nextIndex;
    state.activePattern = res.nextPatternIndex;
    state.patternPageAnchor = null;
    state.synth.setActivePattern(res.nextPatternIndex);
    state.cursorStep = res.nextStep;
    const allAfter = flattenChannelEvents(state.song, state.activeChannel);
    const nextEv = allAfter[state.rhythmNoteIndex];
    if (nextEv && nextEv.kind === "note") {
      syncCursorRowToPitch(state, nextEv.pitch);
    }

    const itemName = res.stampedKind === "triplet" ? status.tripletName :
      res.stampedKind === "rest" ? status.rest : midiToName(res.stampedPitch);
    const durLabel = status.beatLength(
      durationSymbol(res.stampedLength), opt.beatsLabel, dotted && opt.dottedSteps !== opt.steps,
    );
    if (res.orderIncomplete) {
      setStatus(state, status.orderIncomplete, "warn");
    } else if (finished) {
      setStatus(state, status.rhythmDone(res.totalEvents, itemName, durLabel), "ok");
    } else {
      const nextPatId = state.song.patterns[res.nextPatternIndex]?.id ?? "P1";
      const nextTag = nextEv ? rhythmLabel(nextEv) : "";
      setStatus(
        state,
        status.rhythmStamped(
          res.appliedIndex + 1, res.totalEvents, itemName, durLabel, res.nextIndex + 1, nextTag, nextPatId,
        ),
        "ok",
      );
    }
    return true;
  };

  const applyScoreDuration = (baseKey: string, dotted: boolean): boolean => {
    const opt = DURATION_BY_KEY.get(baseKey);
    if (!opt) return false;
    if (resizeSelectedNote(dotted ? opt.dottedSteps : opt.steps)) return true;
    return state.inputMode === "rhythm" ? stampRhythmKey(baseKey, dotted) : applyDurationKey(state, baseKey, dotted);
  };

  state.selectChip = selectChip;
  state.selectLocale = (choice) => {
    state.locale = choice;
    setStatus(state, state.messages.language.changed, "ok");
  };
  state.openMmlDialog = openMmlDialog;
  state.transposeKey = transposeKey;
  state.toggleRhythmMode = toggleRhythmMode;
  state.selectScoreToken = selectScoreToken;
  state.applyDuration = applyScoreDuration;
  state.resizeSelectedNote = resizeSelectedNote;
  state.requestQuit = requestQuit;
  state.openSongsDialog = openSongsDialog;
  state.openSong = openSong;
  state.saveSong = saveCurrentSong;

  focusChannelRegister(state);
  let lastOrderIdx = -1;

  const view = (frame: Frame): void => {
    frameRef = frame;
    state.hitRegions.length = 0;
    if (state.dialog) {
      state.noteDrag = null;
      state.swingDrag = false;
    }
    if (state.inputMode === "repitch") currentRepitch(state);

    const pb = state.synth.getPlaybackState();
    // An active note edit or pass owns the editor cursor while playback advances.
    if (pb.playing && state.playMode === "song" && !currentScoreNote(state) && state.inputMode !== "rhythm" &&
      state.inputMode !== "repitch" && pb.orderIndex !== lastOrderIdx) {
      lastOrderIdx = pb.orderIndex;
      if (state.activePattern !== pb.patternIndex) state.noteDrag = null;
      state.activePattern = pb.patternIndex;
    } else if (!pb.playing) {
      lastOrderIdx = -1;
    }

    // Both TUI controls and editor input can change the selection before this frame.
    if (state.scoreSelection && !currentScoreNote(state)) state.scoreSelection = null;
    currentTriplet(state);
    if (state.rhythmRestAnchor && currentRhythmRestAnchor() === undefined) state.rhythmRestAnchor = null;
    const guard = state.penCapacityAt;
    if (guard && (guard.pattern !== state.activePattern || guard.step !== state.cursorStep)) state.penCapacityAt = null;

    if (pb.playing || state.synth.isActiveSound()) {
      frame.animate();
    }

    paint(frame, frame.rect, { bg: COLORS.bgDeep });

    const [topBar, mainArea, arrangerArea, footerBar] = split(
      frame.rect,
      "rows",
      [1, -1, 4, 1],
    );

    const sidebarWidth = frame.rect.columns >= 96 ? 30 : frame.rect.columns >= 80 ? 25 : 21;
    const [sidebarRect, pianoRect] = split(mainArea, "columns", [sidebarWidth, -1]);

    drawTopBar(frame, topBar, state, triggerExportWav, triggerExportWebScore, triggerExportMidi);
    drawSidebar(frame, sidebarRect, state);
    drawPianoRoll(frame, pianoRect, state);
    drawArranger(frame, arrangerArea, state);
    drawFooter(frame, footerBar, state);

    drawActiveDialog(frame, state);
  };

  const doRiffGenerate = (): void => {
    const pattern = getActivePattern(state);
    if (tripletsIn(pattern, state.activeChannel).length) {
      setStatus(state, state.messages.status.tripletProtected, "warn");
      return;
    }
    state.undo.push(state.song);
    const generated = generateChannelRiff(state.song, state.activeChannel, pattern.steps);
    pattern.notes[state.activeChannel] = generated;
    state.lastWrittenStep = null;
    state.penRelation = "auto";
    focusChannelRegister(state);
    if (generated[0]) {
      state.synth.triggerPreview(state.activeChannel, generated[0].pitch, generated[0].length);
    }
    setStatus(state, state.messages.status.riffGenerated(state.song.channels[state.activeChannel].name, generated.length), "ok");
  };

  const setPrefixRelation = (rel: PitchRelation): void => {
    state.penRelation = state.penRelation === rel ? "auto" : rel;
    announcePitchRelation(state);
  };

  const handleShortcut = createEditorShortcuts({
    pitchMode: () => {
      const channel = state.activeChannel;
      if (channel === 3) return;
      const mode = state.pitchModes[channel] === "nearest" ? "octave" : "nearest";
      state.pitchModes[channel] = mode;
      state.penRelation = "auto";
      setStatus(state, state.messages.ribbon.pitchMode[mode], "info");
    },
    repitch: () => toggleRepitch(state),
    save: saveCurrentSong,
    undo: undoEdit,
    redo: redoEdit,
    chip: () => { state.dialog = "chip"; },
    mml: openMmlDialog,
    riff: () => { if (state.inputMode !== "repitch") doRiffGenerate(); },
    open: openSongsDialog,
    scale: () => { state.dialog = "scale"; },
    rename: () => openRenameDialog(),
    wav: triggerExportWav,
    score: triggerExportWebScore,
    midi: triggerExportMidi,
    patch: () => cycleChannelStyle(state),
    duty: () => cycleChannelDuty(state),
    ghosts: () => toggleGhostNotes(state),
    scaleLock: () => toggleScaleLock(state),
    playMode: () => {
      togglePlayMode(state);
      state.orderPageAnchor = null;
    },
    addOrder: () => appendOrderPattern(state),
    newPattern: () => addPattern(state),
    duplicatePattern: () => duplicatePreviousPattern(state),
    orderNavigation: (key) => {
      const direction = key.name === "left" ? -1 : 1;
      jumpToOrderSlot(state, state.synth.getPlaybackState().orderIndex + direction);
    },
    quit: requestQuit,
  });

  const openRenameDialog = (): void => {
    state.renameDraft = state.song.title;
    state.dialog = "rename";
  };

  const auditionCursorRow = (): void => {
    const pitch = getChannelRows(state)[state.cursorRow];
    if (pitch === undefined) return;
    state.synth.triggerPreview(state.activeChannel, pitch, state.defaultNoteLen);
    const label = state.activeChannel === 3 ? DRUM_LANES[pitch]?.name ?? "Drum" : midiToName(pitch);
    setStatus(state, state.messages.status.auditionPitch(label), "info");
  };

  const toggleGridNote = (): void => {
    const pitch = getChannelRows(state)[state.cursorRow];
    if (pitch === undefined) return;
    state.undo.push(state.song);
    const res = toggleNoteInPattern(getActivePattern(state), state.activeChannel, state.cursorStep, pitch, state.defaultNoteLen);
    syncCursorRowToPitch(state, pitch);
    if (res.added) state.synth.triggerPreview(state.activeChannel, pitch, state.defaultNoteLen);
  };

  const changeGridNoteLength = (delta: number): void => {
    const pattern = getActivePattern(state);
    const pitch = getChannelRows(state)[state.cursorRow];
    const note = pitch === undefined || state.activeChannel === 3 ? undefined
      : findNoteAt(pattern.notes[state.activeChannel], state.cursorStep, pitch);
    if (!note) {
      state.defaultNoteLen = clamp(state.defaultNoteLen + delta, 1, 16);
      setStatus(state, state.messages.status.defaultNoteLength(state.defaultNoteLen), "info");
      return;
    }
    const before = cloneSong(state.song);
    const length = note.length;
    adjustNoteLength(pattern, state.activeChannel, note.step, note.pitch, delta);
    // Record Undo only for a real change, so a key at the length limit keeps Redo intact.
    if (note.length !== length) state.undo.push(before);
    state.defaultNoteLen = Math.min(note.length, STEPS_PER_PATTERN);
    setStatus(state, state.messages.status.noteLength(note.length), "info");
  };

  const clonePatternToNext = (): void => {
    const nextIdx = (state.activePattern + 1) % state.song.patterns.length;
    const src = getActivePattern(state);
    const copyScore = (dst: typeof src) => {
      dst.notes = structuredClone(src.notes);
      if (src.triplets) dst.triplets = structuredClone(src.triplets);
      else delete dst.triplets;
    };
    if (!canEditTripletSong(state, draft => copyScore(draft.patterns[nextIdx]))) return;
    state.undo.push(state.song);
    const dst = state.song.patterns[nextIdx];
    copyScore(dst);
    state.synth.setSong(state.song);
    dst.name = `${src.name} var`;
    state.activePattern = nextIdx;
    state.patternPageAnchor = null;
    state.synth.setActivePattern(nextIdx);
    setStatus(state, state.messages.status.patternCloned(src.id, dst.id), "ok");
  };

  const clearActiveChannel = (): void => {
    const pattern = getActivePattern(state);
    state.undo.push(state.song);
    pattern.notes[state.activeChannel] = [];
    if (state.activeChannel !== 3) setTriplets(pattern, state.activeChannel, []);
    state.synth.setSong(state.song);
    setStatus(state, state.messages.status.channelCleared(state.song.channels[state.activeChannel].name, pattern.id), "info");
  };

  // Each command runs for every character of its key string.
  type CharCommand = readonly [keys: string, run: (ch: string) => void];
  const charCommands = (entries: readonly CharCommand[]) =>
    new Map(entries.flatMap(([keys, run]) => [...keys].map((key) => [key, run] as const)));
  const sharedCommands: readonly CharCommand[] = [
    ["oO", openSongsDialog],
    ["kK", () => { state.dialog = "scale"; }],
    ["lL", () => toggleScaleLock(state)],
    ["nN", openRenameDialog],
    ["jJ", auditionCursorRow],
    ["u", undoEdit],
    ["U", redoEdit],
  ];
  const penCommands = charCommands([
    ...sharedCommands,
    ["gG", () => cycleChannelStyle(state)],
    ["m", () => toggleChannelMix(state, state.activeChannel, "muted")],
    ["M", () => toggleChannelMix(state, state.activeChannel, "solo")],
  ]);
  const gridCommands = charCommands([
    ...sharedCommands,
    ["x", toggleGridNote],
    ["1234", (ch) => selectChannel(state, (Number(ch) - 1) as ChannelId)],
    ["mM", () => toggleChannelMix(state, state.activeChannel, "muted")],
    ["sS", () => toggleChannelMix(state, state.activeChannel, "solo")],
    [",<", () => changeGridNoteLength(-1)],
    [".>", () => changeGridNoteLength(1)],
    ["wW", () => cycleChannelStyle(state)],
    ["dD", () => cycleChannelDuty(state)],
    ["-_", () => changeTempo(state, -1)],
    ["+=", () => changeTempo(state, 1)],
    ["a", () => appendOrderPattern(state)],
    ["A", () => removeOrderSlot(state, state.song.order.length - 1)],
    ["c", clonePatternToNext],
    ["C", clearActiveChannel],
    ["rR", doRiffGenerate],
    ["gG", () => toggleGhostNotes(state)],
    ["eE", triggerExportWav],
  ]);
  const runCharCommand = (commands: ReadonlyMap<string, (ch: string) => void>, ch: string): boolean => {
    const run = commands.get(ch);
    run?.(ch);
    return run !== undefined;
  };

  const keys = (key: Key): boolean => {
    if (key.mouse?.action !== "drag") state.swingDrag = false;
    const hadDrag = state.noteDrag !== null;
    const handled = handleKey(key);
    return handled || (hadDrag && state.noteDrag === null);
  };

  const handleKey = (key: Key): boolean => {
    // 1. Mouse events
    if (key.name === "mouse" && key.mouse) {
      const m = key.mouse;
      const target = m.action === "press" || state.noteDrag ? hitTest(state.hitRegions, m.x, m.y) : undefined;
      if (state.inputMode === "repitch" && target?.pianoCell && m.action === "press") {
        if (m.button === "left") selectRepitchNote(state, target.pianoCell.step, target.pianoCell.pitch);
        return true;
      }
      if ((m.action === "press" || state.noteDrag) && handlePianoNoteDrag(state, m, target)) return true;
      if (m.action === "press" && (m.button === "left" || m.button === "right" || m.button === "middle")) {
        if (!target) return false;
        target.onClick(m.x, m.y, m.button);
        return true;
      }
      if (m.action === "scroll-up" || m.action === "scroll-down") {
        const dir = m.action === "scroll-up" ? "up" : "down";
        const target = hitTestScroll(state.hitRegions, m.x, m.y);
        if (target?.onScroll) {
          target.onScroll(dir);
          return true;
        }
        if (!state.dialog) {
          const step = !state.scaleLock && state.activeChannel !== 3 ? 2 : 1;
          scrollPianoRoll(state, dir === "up" ? -step : step);
          return true;
        }
      }
      return false;
    }

    const canceledDrag = state.noteDrag !== null;
    state.noteDrag = null;
    if (canceledDrag && key.name === "escape") return true;

    const status = state.messages.status;

    // Dialogs take keys before the app; shared commands take precedence over note entry.
    const tripletPrefix = state.tripletPrefix;
    state.tripletPrefix = false;
    if (handleShortcut(key)) return true;
    if (tripletPrefix && key.name === "escape") return true;
    if (handleSelectedNoteKey(key)) return true;
    if (state.inputMode === "rhythm" && state.activeChannel !== 3 && key.name === "char" && !key.alt && !key.ctrl) {
      if (key.text === "{") {
        state.scoreSelection = null;
        state.tripletPrefix = true;
        setStatus(state, status.tripletArmed);
        return true;
      }
      if (tripletPrefix && DURATION_BY_KEY.has(key.text.toLowerCase())) {
        if (key.shift || key.text !== key.text.toLowerCase()) setStatus(state, status.tripletArmed, "warn");
        else stampRhythmKey(key.text, false, true);
        return true;
      }
    }
    if (handleTripletKey(state, key)) return true;

    // Esc when no dialog is open: quick exit hint or Esc twice to quit safely
    if (key.name === "escape" && !state.dialog) {
      if (state.inputMode === "repitch") {
        leaveRepitch(state, true);
        return true;
      }
      if (state.penRelation !== "auto") {
        state.penRelation = "auto";
        setStatus(state, status.relationReset, "info");
        return true;
      }
      setStatus(state, status.quitHint, "warn");
      return true;
    }

    // 3. Function & Navigation Keys
    if (key.name === "f5") {
      state.dialog = "language";
      return true;
    }
    const channel = CHANNEL_KEYS.indexOf(key.name);
    if (channel >= 0) {
      selectChannel(state, channel as ChannelId);
      return true;
    }

    if (key.name === "tab") {
      const delta = key.shift ? 3 : 1;
      selectChannel(state, ((state.activeChannel + delta) % 4) as ChannelId);
      return true;
    }

    if (state.inputMode === "repitch" &&
      !(key.name === "char" && !key.alt && !key.ctrl && [" ", "?", "b", "B", "v", "V", "[", "]"].includes(key.text))) {
      return handleRepitchKey(state, key);
    }
    const pattern = getActivePattern(state);
    const rows = getChannelRows(state);

    if (key.name === "up") {
      if (key.alt) {
        transposeKey(1);
        return true;
      }
      if (state.inputMode === "pen" && state.activeChannel !== 3) {
        if (key.shift) {
          return reapplyRelationToLastNote(state, "up");
        }
        setPrefixRelation("up");
        return true;
      }
      if (key.shift) {
        transposeActiveChannel(state, 1);
      } else if (rows.length > 0) {
        state.cursorRow = Math.max(0, state.cursorRow - 1);
        if (state.activeChannel !== 3) state.penRefMidi = rows[state.cursorRow];
      }
      return true;
    }
    if (key.name === "down") {
      if (key.alt) {
        transposeKey(-1);
        return true;
      }
      if (state.inputMode === "pen" && state.activeChannel !== 3) {
        if (key.shift) {
          return reapplyRelationToLastNote(state, "down");
        }
        setPrefixRelation("down");
        return true;
      }
      if (key.shift) {
        transposeActiveChannel(state, -1);
      } else if (rows.length > 0) {
        state.cursorRow = Math.min(rows.length - 1, state.cursorRow + 1);
        if (state.activeChannel !== 3) state.penRefMidi = rows[state.cursorRow];
      }
      return true;
    }
    if (key.name === "left") {
      if (state.inputMode === "rhythm" && state.activeChannel !== 3) {
        focusRhythmNote(state.rhythmNoteIndex - 1, true);
        const all = flattenChannelEvents(state.song, state.activeChannel);
        const cur = all[state.rhythmNoteIndex];
        if (cur) {
          const lbl = rhythmLabel(cur);
          setStatus(state, `♫ #${state.rhythmNoteIndex + 1}/${all.length} (${lbl})`, "info");
        }
        return true;
      }
      state.cursorStep = (state.cursorStep - 1 + pattern.steps) % pattern.steps;
      state.lastWrittenStep = null;
      return true;
    }
    if (key.name === "right") {
      if (state.inputMode === "rhythm" && state.activeChannel !== 3) {
        focusRhythmNote(state.rhythmNoteIndex + 1, true);
        const all = flattenChannelEvents(state.song, state.activeChannel);
        const cur = all[state.rhythmNoteIndex];
        if (cur) {
          const lbl = rhythmLabel(cur);
          setStatus(state, `♫ #${state.rhythmNoteIndex + 1}/${all.length} (${lbl})`, "info");
        }
        return true;
      }
      state.cursorStep = (state.cursorStep + 1) % pattern.steps;
      state.lastWrittenStep = null;
      return true;
    }
    if (key.name === "pageup" && rows.length > 0) {
      scrollPianoRoll(state, -6);
      return true;
    }
    if (key.name === "pagedown" && rows.length > 0) {
      scrollPianoRoll(state, 6);
      return true;
    }
    if (key.name === "home") {
      if (state.inputMode === "rhythm" && state.activeChannel !== 3) {
        focusRhythmNote(0, true);
        setStatus(state, status.firstRhythmItem, "info");
        return true;
      }
      state.cursorStep = 0;
      state.lastWrittenStep = null;
      return true;
    }
    if (key.name === "end") {
      if (state.inputMode === "rhythm" && state.activeChannel !== 3) {
        const all = flattenChannelEvents(state.song, state.activeChannel);
        focusRhythmNote(all.length - 1, true);
        setStatus(state, status.lastRhythmItem(all.length), "info");
        return true;
      }
      state.cursorStep = pattern.steps - 1;
      state.lastWrittenStep = null;
      return true;
    }

    if (key.name === "enter") {
      if (overlapsTriplets(pattern, state.activeChannel, state.cursorStep, 1)) {
        setStatus(state, status.tripletProtected, "warn");
        return true;
      }
      const pitch = rows[state.cursorRow];
      if (pitch !== undefined) {
        state.undo.push(state.song);
        const res = toggleNoteInPattern(
          pattern,
          state.activeChannel,
          state.cursorStep,
          pitch,
          state.defaultNoteLen,
        );
        syncCursorRowToPitch(state, pitch);
        if (res.added) {
          state.lastWrittenStep = state.cursorStep;
          state.lastWrittenPitch = pitch;
          if (state.activeChannel !== 3) state.penRefMidi = pitch;
          state.synth.triggerPreview(state.activeChannel, pitch, state.defaultNoteLen);
          const label =
            state.activeChannel === 3
              ? DRUM_LANES[pitch]?.name ?? "Drum"
              : midiToName(pitch);
          setStatus(state, state.messages.status.placed(label, state.cursorStep + 1, ""), "ok");
        } else {
          setStatus(state, state.messages.status.noteRemoved(state.cursorStep + 1), "info");
        }
      }
      return true;
    }

    if (key.name === "backspace" || key.name === "delete") {
      if (state.inputMode === "rhythm" && state.activeChannel !== 3) {
        focusRhythmNote(state.rhythmNoteIndex - 1, true);
        const all = flattenChannelEvents(state.song, state.activeChannel);
        const cur = all[state.rhythmNoteIndex];
        if (cur) {
          const lbl = rhythmLabel(cur);
          setStatus(state, status.previousRhythmItem(state.rhythmNoteIndex + 1, all.length, lbl), "info");
        }
        return true;
      }
      if (state.inputMode === "pen" && key.name === "backspace") {
        return erasePenBackward(state);
      }
      const pitch = rows[state.cursorRow];
      if (pitch !== undefined) {
        const existing = findNoteAt(pattern.notes[state.activeChannel], state.cursorStep, pitch);
        if (existing) {
          state.undo.push(state.song);
          toggleNoteInPattern(
            pattern,
            state.activeChannel,
            state.cursorStep,
            pitch,
            state.defaultNoteLen,
          );
          syncCursorRowToPitch(state, pitch);
          setStatus(state, state.messages.status.noteErased, "info");
        }
      }
      return true;
    }

    if (key.name !== "char") return false;
    const ch = key.text;

    // 4. Universal single-char keys
    if (ch === " ") {
      togglePlayback(state);
      return true;
    }

    if (ch === "?") {
      state.dialog = "help";
      return true;
    }

    if ((ch === "b" || ch === "B") && !key.alt) {
      toggleRhythmMode();
      return true;
    }

    if ((ch === "v" || ch === "V") && !key.alt) {
      state.scoreSelection = null;
      leaveRepitch(state);
      state.inputMode = state.inputMode === "grid" ? "pen" : "grid";
      setStatus(
        state,
        state.inputMode === "pen" ? status.pitchReady : status.gridReady,
        "info",
      );
      return true;
    }

    if ((ch === "[" || ch === "]") && !key.alt) {
      const forward = ch === "]";
      const count = state.song.patterns.length;
      const index = (state.activePattern + (forward ? 1 : count - 1)) % count;
      selectPattern(state, index, forward ? 0 : state.cursorStep);
      const pattern = getActivePattern(state);
      setStatus(state, status.patternSelected(pattern.id, pattern.name, forward));
      return true;
    }

    if (ch === "(" || ch === ")") {
      changeTempo(state, ch === "(" ? -1 : 1);
      return true;
    }
    if (ch === "i" || ch === "I") {
      state.dialog = "chip";
      return true;
    }
    if (ch === "p" || ch === "P") {
      togglePlayMode(state);
      return true;
    }

    // 4.5. RHYTHM MODE (<박자 모드>: q/a/s/d/f + Shift/Option 점음표로 기존 음열에 리듬 찍기!)
    if (state.inputMode === "rhythm" && state.activeChannel !== 3) {
      const duration = readDurationKey(key);
      if (duration) return stampRhythmKey(duration.baseKey, duration.dotted);
      if (ch === "0" || ch === "r" || ch === "R") {
        const before = cloneSong(state.song);
        const restAnchor = currentRhythmRestAnchor();
        let moved: ReturnType<typeof insertRestBeforeEvent>;
        try {
          moved = insertRestBeforeEvent(
            state.song,
            state.activeChannel,
            state.rhythmNoteIndex,
            state.defaultNoteLen,
            restAnchor,
          );
        } catch (err) {
          if (!(err instanceof RhythmOverflowError || err instanceof TripletError)) throw err;
          setStatus(state, err instanceof TripletError ? status.tripletRejected(err.message) : status.rhythmOverflow(err.message), "warn");
          return true;
        }
        if (moved) {
          state.undo.push(before);
          state.synth.setSong(state.song);
          state.activePattern = moved.patternIndex;
          state.patternPageAnchor = null;
          state.synth.setActivePattern(moved.patternIndex);
          state.cursorStep = moved.step;
          // Inserting a rest can add a new event before the selected note.
          state.rhythmNoteIndex = findGlobalEventIndex(
            state.song, state.activeChannel, moved.patternIndex, moved.step,
          );
          state.rhythmRestAnchor = restAnchor === undefined ? null : {
            index: state.rhythmNoteIndex,
            step: moved.patternIndex * STEPS_PER_PATTERN + moved.step,
          };
          if (moved.spannedMultiBar && state.playMode === "pattern") {
            state.playMode = "song";
            state.synth.setPlayMode("song");
          }
          setStatus(state, moved.orderIncomplete ? status.orderIncomplete : status.insertedRhythmRest(state.defaultNoteLen),
            moved.orderIncomplete ? "warn" : "ok");
        }
        return true;
      }
      if (ch >= "1" && ch <= "7") {
        setStatus(state, status.rhythmHint, "info");
        return true;
      }
      if (ch === "o" || ch === "O") {
        openSongsDialog();
        return true;
      }
      if (ch === "k" || ch === "K") {
        state.dialog = "scale";
        return true;
      }
      if (ch === "u" || ch === "U") {
        const changed = ch === "u" ? undoEdit() : redoEdit();
        if (changed && !currentScoreNote(state)) focusRhythmNote(state.rhythmNoteIndex, false);
        return true;
      }
      return false;
    }

    // 5. PEN MODE (음정 모드: 상대음 1-7 + 관계 ↑↓= + 홈로우 박자 q/a/s/d/f + Option/Shift 점음표)
    if (state.inputMode === "pen") {
      if (state.activeChannel === 3) {
        // Drum Pen: 1-7 or K S C T H O L X (Shift+Letter stacks on same step), R rest
        if (ch >= "1" && ch <= "7" && !key.alt) {
          writePenDrumHit(state, parseInt(ch, 10) - 1, false);
          return true;
        }
        const lower = ch.toLowerCase();
        if (DRUM_PEN_KEY_MAP[lower] !== undefined && !key.alt) {
          const stack = ch !== lower;
          writePenDrumHit(state, DRUM_PEN_KEY_MAP[lower], stack);
          return true;
        }
        if (ch === "0" || ch === "r" || ch === "R" || ch === ".") {
          state.cursorStep = (state.cursorStep + 1) % pattern.steps;
          setStatus(state, status.drumRest(state.cursorStep + 1), "info");
          return true;
        }
        if (ch === "g" || ch === "G") {
          cycleChannelStyle(state);
          return true;
        }
        if (ch === "u") {
          undoEdit();
          return true;
        }
        if (ch === "U") {
          redoEdit();
          return true;
        }
        return false;
      }

      // ── MELODIC PEN MODE ─────────────────────────────────────────────────

      // A–C. Natural, flat, or sharp relative degrees.
      const degree = readDegreeKey(key);
      if (degree) {
        writePenRelativeDegree(state, degree.degree, degree.accidental);
        return true;
      }

      // D. Left-hand Duration system: q a s d f  (+ Option or Shift for dotted ×1.5!)
      const duration = readDurationKey(key);
      if (duration) return applyDurationKey(state, duration.baseKey, duration.dotted);

      // Dotted toggle fallback: '.'
      if (ch === ".") {
        state.defaultNoteLen = toggleDottedDuration(state.defaultNoteLen);
        setStatus(
          state,
          status.dotted(durationSymbol(state.defaultNoteLen), state.defaultNoteLen),
          "info",
        );
        return true;
      }

      // E. Pitch relation shortcuts (left-hand mirror of ↑/↓/=):
      //    w = next note ↗ UP,  x = next note ↘ DOWN,  e / = = next note ＝ SAME
      //    W = post-edit last note ↗ UP,  X = post-edit ↘ DOWN,  E = post-edit ＝ SAME
      if (ch === "w") {
        setPrefixRelation("up");
        return true;
      }
      if (ch === "W") {
        return reapplyRelationToLastNote(state, "up");
      }
      if (ch === "x") {
        setPrefixRelation("down");
        return true;
      }
      if (ch === "X") {
        return reapplyRelationToLastNote(state, "down");
      }
      if (ch === "e" || ch === "=") {
        setPrefixRelation("same");
        return true;
      }
      if (ch === "E") {
        return reapplyRelationToLastNote(state, "same");
      }

      // F. Rest (쉼표): 0 (primary!) or r (alias) — erases any overlapping note & flows across bars!
      if (ch === "0" || ch === "r" || ch === "R") {
        if (isAtPenCapacity(state)) return true;
        const step = state.cursorStep;
        const restLen = Math.max(1, Math.min(state.defaultNoteLen, pattern.steps - step));
        if (overlapsTriplets(pattern, state.activeChannel, step, restLen)) {
          setStatus(state, status.tripletProtected, "warn");
          return true;
        }
        const list = pattern.notes[state.activeChannel];
        // Clear any existing note starting inside this rest slot so rewriting with 0 cleanly creates a rest
        let cleared = false;
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i].step >= step && list[i].step < step + restLen) {
            if (!cleared) {
              state.undo.push(state.song);
              cleared = true;
            }
            list.splice(i, 1);
          }
        }
        state.lastWrittenStep = null;
        state.penRelation = "auto";
        if (step + restLen >= pattern.steps) {
          const nextPatIdx = state.activePattern + 1;
          if (nextPatIdx < MAX_PATTERNS) {
            while (state.song.patterns.length <= nextPatIdx) {
              state.song.patterns.push(createEmptyPattern(state.song.patterns.length));
            }
            state.activePattern = nextPatIdx;
            state.patternPageAnchor = null;
            state.synth.setActivePattern(nextPatIdx);
            state.cursorStep = 0;
          } else {
            state.cursorStep = step;
            state.penCapacityAt = { pattern: state.activePattern, step };
          }
        } else {
          state.cursorStep = step + restLen;
        }
        setStatus(
          state,
          status.penRest(durationSymbol(restLen), getActivePattern(state).id, state.cursorStep + 1),
          "info",
        );
        return true;
      }

      // G. Tie (붙임줄): t
      if (ch === "t" || ch === "T") {
        return tieLastPenNote(state);
      }

      // H. Base octave for first note / gutter 1..7 reference: z (down) / c (up)
      if (ch === "z" || ch === "Z") {
        state.penOctave = clamp(state.penOctave - 1, 1, 6);
        state.penRefMidi = clamp((state.penOctave + 1) * 12 + state.song.rootNote, 24, 84);
        syncCursorRowToPitch(state, state.penRefMidi);
        setStatus(
          state,
          status.penOctave(state.penOctave, midiToName(state.penRefMidi)),
          "info",
        );
        return true;
      }
      if (ch === "c" || ch === "C") {
        state.penOctave = clamp(state.penOctave + 1, 1, 6);
        state.penRefMidi = clamp((state.penOctave + 1) * 12 + state.song.rootNote, 36, 96);
        syncCursorRowToPitch(state, state.penRefMidi);
        setStatus(
          state,
          status.penOctave(state.penOctave, midiToName(state.penRefMidi)),
          "info",
        );
        return true;
      }

      // I. Non-conflicting DAW quick commands in PEN Mode
      return runCharCommand(penCommands, ch);
    }

    // 6. GRID MODE (classic 2D Piano Roll cursor shortcuts)
    return runCharCommand(gridCommands, ch);
  };

  return {
    state,
    options: {
      view,
      keys,
      mouse: true,
      surfaces: false, // Keep controls on CHIP-1's own panel colors.
      theme: CHIP1_THEME,
    },
    initChip: async () => {
      const id = await synth.setChipEngine(state.song.chip);
      frameRef?.redraw();
      return id;
    },
    startAudio: () => audio.startStream(),
    requestQuit,
    mcp: {
      snapshot: () => ({ song: state.song, documentId, historyRevision: state.undo.revision,
        savedSnapshot: state.savedSnapshot, activePattern: state.activePattern, activeChannel: state.activeChannel,
        cursorStep: state.cursorStep, cursorPitch: getChannelRows(state)[state.cursorRow] ?? null,
        scoreSelection: currentScoreNote(state), tripletSelection: currentTriplet(state) }),
      ready: () => frameRef !== null && !state.dialog && !state.noteDrag,
      approve: (review, signal) => new Promise<boolean>(resolve => {
        if (signal.aborted || !frameRef || state.dialog || state.noteDrag) return resolve(false);
        const cancel = () => finish(false);
        const finish = (approved: boolean) => {
          if (state.mcpReview?.finish !== finish) return;
          signal.removeEventListener("abort", cancel);
          state.mcpReview = null;
          if (state.dialog === "mcpReview") state.dialog = null;
          frameRef?.redraw();
          resolve(approved);
        };
        state.mcpReview = { ...review, expandedBar: review.bars?.[0]?.bar ?? null, finish };
        state.dialog = "mcpReview";
        signal.addEventListener("abort", cancel, { once: true });
        frameRef.redraw();
      }),
      apply: async (song, beforePublish) => {
        const switching = synth.activeChipId !== song.chip;
        // Prepare the actual live driver before publishing the song or pushing Undo.
        const prepared = switching ? await synth.prepareChipDriver(song.chip) : null;
        try {
          beforePublish();
        } catch (err) {
          prepared?.dispose();
          throw err;
        }
        state.undo.push(state.song);
        synth.stop(true);
        if (switching) synth.installChipDriver(prepared);
        applySong(song);
        synth.resetToStart();
        state.scoreSelection = null;
        state.rhythmNoteIndex = 0;
        focusChannelRegister(state);
        if (state.inputMode === "rhythm" && !focusRhythmNote(0, false)) {
          state.inputMode = "pen";
        }
        setStatus(state, state.messages.mcp.applied, "ok");
        frameRef?.redraw();
      },
      undo: () => {
        const undone = undoEdit();
        frameRef?.redraw();
        return undone;
      },
      canAudition: () => audio.canAudition(),
      audition: async (pcm, signal) => {
        if (!await audio.queueAudition(pcm, signal)) return false;
        setStatus(state, state.messages.mcp.auditioning, "info");
        frameRef?.redraw();
        return true;
      },
      stopAudition: () => audio.stopAudition(),
    },
    dispose: () => {
      state.mcpReview?.finish(false);
      frameRef = null;
      audio.dispose();
      synth.dispose();
    },
    isDirty: () => isSongDirty(state),
    saveRecovery: () => {
      if (!isSongDirty(state)) return null;
      return saveRecoveryCopy(state.song, config.saveDir);
    },
  };
}
