import path from "node:path";
import {
  type AppOptions,
  type Frame,
  type Key,
  matchesShortcut,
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
import { exportSongToWebScore } from "../export/webScore.ts";
import { DEFAULT_LOCALE, getMessages, type Locale } from "../i18n/index.ts";
import { generateChannelRiff } from "../model/generator.ts";
import {
  channelToMml,
  DURATION_OPTIONS,
  durationSymbol,
  formatRelativeDegree,
  MAC_OPTION_DURATION_MAP,
  midiToRelativeDegree,
  type PitchRelation,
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
import { clamp, keyScaleLabel, midiToName } from "../model/theory.ts";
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
import { addPattern, appendOrderPattern, drawArranger, duplicatePreviousPattern, jumpToOrderSlot, removeOrderSlot } from "./arranger.ts";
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
import { drawSidebar } from "./sidebar.ts";
import {
  announcePitchRelation,
  type AppState,
  focusChannelRegister,
  getActivePattern,
  getChannelRows,
  isSongDirty,
  scrollPianoRoll,
  setStatus,
  syncCursorRowToPitch,
  type UnsavedAction,
} from "./state.ts";
import { CHIP1_THEME, COLORS, hitTest, hitTestScroll } from "./theme.ts";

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
}

const DRUM_PEN_KEY_MAP: Record<string, number> = Object.fromEntries(
  DRUM_LANES.map((d) => [d.penKey.toLowerCase(), d.id]),
);

const DURATION_BY_KEY = new Map(DURATION_OPTIONS.map((d) => [d.key, d]));

function drawTopBar(
  frame: Frame,
  rect: Rect,
  state: AppState,
  onExportWav: () => void,
  onExportScore: () => void,
): void {
  paint(frame, rect, { bg: COLORS.bgHeader });
  const y = rect.y;
  let x = rect.x + 1;
  const maxX = rect.x + rect.columns - 1;
  const pb = state.synth.getPlaybackState();

  const brand = "◆ CHIP-1";
  text(frame, x, y, brand, { fg: COLORS.accentCyan, bg: COLORS.bgHeader, bold: true });
  x += brand.length + 2;

  const languageLabel = state.locale === "ko" ? "[KO]" : "[EN]";
  if (x + languageLabel.length <= maxX) {
    text(frame, x, y, languageLabel, { fg: COLORS.accentCyan, bg: COLORS.bgSelected, bold: true });
    state.hitRegions.push({
      rect: { x, y, columns: languageLabel.length, rows: 1 },
      onClick: (_mx, _my, button) => {
        if (button === "left") state.dialog = "language";
      },
    });
    x += languageLabel.length + 2;
  }

  const titleText = truncate(state.song.title, 18, "…", frame.cells.ambiguousWidth);
  const titleWidth = Math.max(4, widthOf(titleText, frame.cells.ambiguousWidth));
  text(frame, x, y, titleText, { fg: COLORS.textMain, bg: COLORS.bgHeader, bold: true });
  state.hitRegions.push({
    rect: { x, y, columns: titleWidth, rows: 1 },
    onClick: () => {
      state.renameDraft = state.song.title;
      state.dialog = "rename";
    },
  });
  x += titleWidth + 2;

  const playLabel = pb.playing ? " ■ STOP " : " ▶ PLAY ";
  if (x + playLabel.length < maxX) {
    text(frame, x, y, playLabel, {
      fg: COLORS.bgDeep,
      bg: pb.playing ? COLORS.accentRed : COLORS.accentGreen,
      bold: true,
    });
    state.hitRegions.push({
      rect: { x, y, columns: playLabel.length, rows: 1 },
      onClick: () => {
        if (state.synth.getPlaybackState().playing) {
          state.synth.stop(false);
          setStatus(state, "Paused", "info");
        } else {
          state.synth.start(false);
          setStatus(state, `Playing "${state.song.title}"`, "ok");
        }
      },
    });
    x += playLabel.length + 1;
  }

  const chipInfo = chipEngineInfo(state.song.chip);
  const chipLabel = ` ${chipInfo.shortName} `;
  if (x + chipLabel.length < maxX) {
    text(frame, x, y, chipLabel, {
      fg: COLORS.bgDeep,
      bg: COLORS.accentPurple,
      bold: true,
    });
    state.hitRegions.push({
      rect: { x, y, columns: chipLabel.length, rows: 1 },
      onClick: () => {
        state.dialog = "chip";
      },
    });
    x += chipLabel.length + 2;
  }

  const bpmStr = `BPM ${state.song.bpm}`;
  if (x + bpmStr.length + 7 < maxX) {
    text(frame, x, y, bpmStr, { fg: COLORS.accentGold, bg: COLORS.bgHeader, bold: true });
    x += bpmStr.length + 1;

    text(frame, x, y, "[-]", { fg: COLORS.textMain, bg: COLORS.bgSelected });
    state.hitRegions.push({
      rect: { x, y, columns: 3, rows: 1 },
      onClick: () => {
        state.song.bpm = clamp(state.song.bpm - 4, 60, 240);
        setStatus(state, `Tempo: ${state.song.bpm} BPM`, "info");
      },
    });
    x += 3;

    text(frame, x, y, "[+]", { fg: COLORS.textMain, bg: COLORS.bgSelected });
    state.hitRegions.push({
      rect: { x, y, columns: 3, rows: 1 },
      onClick: () => {
        state.song.bpm = clamp(state.song.bpm + 4, 60, 240);
        setStatus(state, `Tempo: ${state.song.bpm} BPM`, "info");
      },
    });
    x += 5;
  }

  const keyStr = `KEY:${keyScaleLabel(state.song.rootNote, state.song.scale)}`;
  if (x + keyStr.length + 14 < maxX) {
    text(frame, x, y, "[-]", { fg: COLORS.accentBlue, bg: COLORS.bgSelected });
    state.hitRegions.push({
      rect: { x, y, columns: 3, rows: 1 },
      onClick: () => {
        state.transposeKey?.(-1);
      },
    });
    x += 3;

    text(frame, x, y, ` ${keyStr} `, { fg: COLORS.bgDeep, bg: COLORS.accentBlue, bold: true });
    state.hitRegions.push({
      rect: { x, y, columns: keyStr.length + 2, rows: 1 },
      onClick: () => {
        state.dialog = "scale";
      },
    });
    x += keyStr.length + 2;

    text(frame, x, y, "[+]", { fg: COLORS.accentBlue, bg: COLORS.bgSelected });
    state.hitRegions.push({
      rect: { x, y, columns: 3, rows: 1 },
      onClick: () => {
        state.transposeKey?.(1);
      },
    });
    x += 4;

    const lockStr = state.scaleLock ? "[LOCK]" : "[CHRO]";
    text(frame, x, y, lockStr, {
      fg: COLORS.bgDeep,
      bg: state.scaleLock ? COLORS.accentCyan : COLORS.textDim,
      bold: true,
    });
    state.hitRegions.push({
      rect: { x, y, columns: lockStr.length, rows: 1 },
      onClick: () => {
        state.scaleLock = !state.scaleLock;
        focusChannelRegister(state);
        setStatus(
          state,
          state.scaleLock ? "Scale Lock ON" : "Chromatic view (all 12 semitones)",
          "info",
        );
      },
    });
    x += lockStr.length + 1;
  }

  const rightBtns: { label: string; fg: `#${string}`; onClick: () => void }[] = [
    {
      label: "[SONGS]",
      fg: COLORS.accentPink,
      onClick: () => {
        state.openSongsDialog?.();
      },
    },
    {
      label: "[WAV]",
      fg: COLORS.accentGreen,
      onClick: onExportWav,
    },
    {
      label: "[SCORE]",
      fg: COLORS.accentCyan,
      onClick: onExportScore,
    },
    {
      label: "[?]",
      fg: COLORS.accentGold,
      onClick: () => {
        state.dialog = "help";
      },
    },
    {
      label: "[×]",
      fg: COLORS.accentRed,
      onClick: () => {
        state.requestQuit?.();
      },
    },
  ];

  let rx = maxX;
  for (let i = rightBtns.length - 1; i >= 0; i--) {
    const btn = rightBtns[i];
    rx -= btn.label.length;
    if (rx <= x) break;
    text(frame, rx, y, btn.label, { fg: btn.fg, bg: COLORS.bgHeader, bold: true });
    state.hitRegions.push({
      rect: { x: rx, y, columns: btn.label.length, rows: 1 },
      onClick: btn.onClick,
    });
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
  setStatus(state, `${ch.name} patch → ${patch}`, "ok");
}

function cycleChannelDuty(state: AppState): void {
  const ch = state.song.channels[state.activeChannel];
  if (ch.kind !== "pulse") {
    setStatus(state, "Duty cycle applies to CH1/CH2 (use G / Ctrl+W for patch)", "info");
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
  setStatus(state, `${ch.name} duty → ${Math.round(ch.duty * 1000) / 10}%`, "ok");
}

function transposeActiveChannel(state: AppState, semitones: number): void {
  if (state.activeChannel === 3) return;
  const pattern = getActivePattern(state);
  const notes = pattern.notes[state.activeChannel];
  if (notes.length === 0) return;
  state.undo.push(state.song);
  for (const n of notes) {
    n.pitch = clamp(n.pitch + semitones, 24, 96);
  }
  state.penRefMidi = clamp(state.penRefMidi + semitones, 24, 96);
  setStatus(
    state,
    `Transposed ${state.song.channels[state.activeChannel].name} ${semitones > 0 ? `+${semitones}` : semitones} st`,
    "ok",
  );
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
  );
  if (pitch === null) return;

  const len = Math.max(1, Math.min(state.defaultNoteLen, pattern.steps - step));
  const list = pattern.notes[state.activeChannel];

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

  const missingFromOrder = !state.song.order.includes(state.activePattern);
  const orderIncomplete = missingFromOrder && state.song.order.length >= MAX_ORDER_LENGTH;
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
  const relBadge = relUsed === "auto" ? "" : ` (${state.messages.ribbon.relation[relUsed]})`;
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
      state.messages.ribbon.relation[relation],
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

  state.undo.push(state.song);
  const nextEnd = Math.min(pattern.steps, target.step + target.length + state.defaultNoteLen);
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
    setStatus(
      state,
      pattern.notes[3].length < before
        ? `Erased drum step ${targetStep + 1}`
        : `Pen rewound to step ${targetStep + 1}`,
      "info",
    );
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
  setStatus(state, `Pen at step ${state.cursorStep + 1}`, "info");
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
    setStatus(state, `✎ Drum ${laneInfo.name} @ step ${step + 1}`, "ok");
  } else {
    setStatus(state, `✎ Stacked ${laneInfo.name} @ step ${step + 1} (same step)`, "ok");
  }
}

export function createChip1App(config: Chip1AppConfig = {}): Chip1Controller {
  const initialSong = config.initialSong ?? createOverworldQuest();
  const synth = new ChipSynth(initialSong);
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
    scoreSelection: null,
    repitch: null,
    penOctave: 5,
    penRefMidi: 72,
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
    penCapacityAt: null,
    statusText: getMessages(locale).status.pitchReady,
    statusKind: "info",
    statusVersion: 0,
    hitRegions: [],
    onQuit: config.onQuit,
  };

  const loadChipEngine = (id: ChipEngineId, announce: boolean): void => {
    const info = chipEngineInfo(id);
    if (announce) setStatus(state, `Loading ${info.name}...`, "info");
    void synth
      .setChipEngine(id)
      .then((loaded) => {
        if (announce) {
          const loadedInfo = CHIP_ENGINE_MAP[loaded] ?? CHIP_ENGINE_MAP.dsp;
          setStatus(state, `Sound Chip → ${loadedInfo.name} (${loadedInfo.core})`, "ok");
        }
        frameRef?.redraw();
      })
      .catch((err) => {
        setStatus(
          state,
          `Chip init failed (${err instanceof Error ? err.message : String(err)}), using DSP`,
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
      setStatus(state, "Nothing to undo", "info");
      return false;
    }
    const repitch = state.repitch;
    applySong(prev);
    restoreRepitchPosition(state, repitch, false);
    setStatus(state, "Undo", "info");
    return true;
  };

  const redoEdit = (): boolean => {
    const next = state.undo.redo(state.song);
    if (!next) {
      setStatus(state, "Nothing to redo", "info");
      return false;
    }
    const repitch = state.repitch;
    applySong(next);
    restoreRepitchPosition(state, repitch, true);
    setStatus(state, "Redo", "info");
    return true;
  };

  const saveCurrentSong = (): string | null => {
    const status = state.messages.status;
    try {
      const saved = saveSongToFile(state.song, config.saveDir, state.songFile);
      state.songFile = saved;
      state.savedSnapshot = JSON.stringify(state.song);
      setStatus(state, status.saved(path.basename(saved.filePath)), "ok");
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
    guardUnsaved("quit", () => state.onQuit?.());
    frameRef?.redraw();
  };

  const openSong = (song: Song, revision: SongFileRevision | null): void => {
    guardUnsaved("open", () => {
      // History belongs to the document, not to the next file opened in the editor.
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
    setStatus(state, `Rendering WAV via ${chipInfo.shortName}...`, "info");
    void exportSongToWavWithChip(state.song, {
      mode: state.playMode,
      patternIndex: state.activePattern,
      dir: config.exportDir,
    })
      .then((res) => {
        setStatus(
          state,
          `Exported ${path.basename(res.filePath)}${res.replaced ? " (replaced previous export)" : ""} via ${chipInfo.shortName} (${res.durationSec.toFixed(1)}s, ${Math.round(res.bytes / 1024)}KB)`,
          "ok",
        );
      })
      .catch((err) => {
        setStatus(
          state,
          `WAV export failed: ${err instanceof Error ? err.message : String(err)}`,
          "warn",
        );
      })
      .finally(finishExport);
  };

  const triggerExportWebScore = (): void => {
    if (!beginExport()) return;
    setStatus(state, "Exporting VexFlow Web Score (.html)...", "info");
    void exportSongToWebScore(state.song, {
      dir: config.exportDir,
      embedAudio: true,
    })
      .then((res) => {
        setStatus(
          state,
          `Web Score saved: ${path.basename(res.filePath)}${res.replaced ? " (replaced previous export)" : ""} (${res.bars} bars, ${Math.round(res.bytes / 1024)}KB)`,
          "ok",
        );
      })
      .catch((err) => {
        setStatus(
          state,
          `Score export failed: ${err instanceof Error ? err.message : String(err)}`,
          "warn",
        );
      })
      .finally(finishExport);
  };

  const transposeKey = (semitones: number): void => {
    state.undo.push(state.song);
    state.song.rootNote = ((state.song.rootNote + semitones) % 12 + 12) % 12;
    for (const pat of state.song.patterns) {
      for (let chId = 0; chId < 3; chId++) {
        for (const n of pat.notes[chId]) {
          n.pitch = clamp(n.pitch + semitones, 24, 96);
        }
      }
    }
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
    const all = flattenChannelEvents(state.song, state.activeChannel);
    if (all.length === 0) return false;
    const idx = clamp(eventIndex, 0, all.length - 1);
    const ev = all[idx];
    const start = rhythmEventStart(ev, restAnchor);
    const patIdx = Math.floor(start / STEPS_PER_PATTERN);
    const localStep = start % STEPS_PER_PATTERN;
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

  const scoreSelectionIsCurrent = (): boolean => {
    const selected = state.scoreSelection;
    return selected !== null && selected.channel === state.activeChannel &&
      selected.pattern === getActivePattern(state) && selected.note.step === state.cursorStep &&
      selected.pattern.notes[selected.channel].includes(selected.note);
  };

  const scoreEventIndex = (events: readonly GlobalEvent[], step: number, isRest: boolean): number => {
    const at = state.activePattern * STEPS_PER_PATTERN + step;
    return events.findIndex((event) => isRest
      ? event.kind === "rest" && event.globalStep <= at && at < event.globalStep + event.length
      : event.kind === "note" && event.globalStep === at);
  };

  const announceRhythmSelection = (events: readonly GlobalEvent[]): void => {
    const status = state.messages.status;
    const current = events[state.rhythmNoteIndex];
    const label = current.kind === "rest" ? status.rest : midiToName(current.pitch);
    setStatus(state, status.rhythmReady(state.rhythmNoteIndex + 1, events.length, label), "ok");
  };

  const selectScoreToken = (step: number, isRest: boolean): void => {
    if (state.inputMode === "repitch") {
      if (!isRest) selectRepitchNote(state, step);
      return;
    }
    const channel = state.activeChannel;
    state.scoreSelection = null;
    if (state.inputMode === "rhythm" && channel !== 3) {
      const events = flattenChannelEvents(state.song, channel);
      const index = scoreEventIndex(events, step, isRest);
      if (index >= 0 && focusRhythmNote(index, false, state.activePattern * STEPS_PER_PATTERN)) {
        announceRhythmSelection(events);
      }
      return;
    }
    state.cursorStep = step;
    if (channel === 3 || isRest) return;
    const pattern = getActivePattern(state);
    const note = pattern.notes[channel].find((candidate) => candidate.step === step);
    if (!note) return;
    state.scoreSelection = { pattern, channel, note };
    state.penRefMidi = note.pitch;
    syncCursorRowToPitch(state, note.pitch);
    setStatus(state, state.messages.status.scoreNoteSelected(midiToName(note.pitch)), "info");
  };

  const toggleRhythmMode = (): void => {
    const status = state.messages.status;
    if (state.activeChannel === 3) {
      setStatus(state, status.drumsHint, "info");
      return;
    }
    if (state.inputMode === "rhythm") {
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
    const selectedIndex = scoreSelectionIsCurrent() ? scoreEventIndex(all, state.cursorStep, false) : -1;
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

  const stampRhythmKey = (baseKey: string, dotted: boolean): boolean => {
    const status = state.messages.status;
    const opt = DURATION_BY_KEY.get(baseKey);
    if (!opt) return false;
    const steps = dotted ? opt.dottedSteps : opt.steps;
    state.defaultNoteLen = steps;
    const before = cloneSong(state.song);

    let res: ReturnType<typeof stampRhythmOnEvent>;
    try {
      res = stampRhythmOnEvent(state.song, state.activeChannel, state.rhythmNoteIndex, steps, currentRhythmRestAnchor());
    } catch (err) {
      if (!(err instanceof RhythmOverflowError)) throw err;
      setStatus(state, status.rhythmOverflow(err.message), "warn");
      return true;
    }
    if (!res) {
      setStatus(state, status.nothingToStamp, "warn");
      return true;
    }
    state.undo.push(before);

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

    const itemName = res.stampedKind === "rest" ? status.rest : midiToName(res.stampedPitch);
    const durLabel = status.beatLength(
      durationSymbol(res.stampedLength), opt.beatsLabel, dotted && opt.dottedSteps !== opt.steps,
    );
    if (res.orderIncomplete) {
      setStatus(state, status.orderIncomplete, "warn");
    } else if (finished) {
      setStatus(state, status.rhythmDone(res.totalEvents, itemName, durLabel), "ok");
    } else {
      const nextPatId = state.song.patterns[res.nextPatternIndex]?.id ?? "P1";
      const nextTag = nextEv?.kind === "rest" ? status.rest : nextEv ? midiToName(nextEv.pitch) : "";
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

  state.selectChip = selectChip;
  state.selectLocale = (choice) => {
    state.locale = choice;
    setStatus(state, state.messages.language.changed, "ok");
  };
  state.openMmlDialog = openMmlDialog;
  state.transposeKey = transposeKey;
  state.toggleRhythmMode = toggleRhythmMode;
  state.selectScoreToken = selectScoreToken;
  state.stampRhythmKey = stampRhythmKey;
  state.requestQuit = requestQuit;
  state.openSongsDialog = openSongsDialog;
  state.openSong = openSong;
  state.saveSong = saveCurrentSong;

  focusChannelRegister(state);
  let lastOrderIdx = -1;

  const view = (frame: Frame): void => {
    frameRef = frame;
    state.hitRegions.length = 0;
    if (state.inputMode === "repitch") currentRepitch(state);

    const pb = state.synth.getPlaybackState();
    // A pitch-only or rhythm pass owns the editor cursor while playback advances.
    if (pb.playing && state.playMode === "song" && state.inputMode !== "rhythm" &&
      state.inputMode !== "repitch" && pb.orderIndex !== lastOrderIdx) {
      lastOrderIdx = pb.orderIndex;
      if (state.activePattern !== pb.patternIndex) state.noteDrag = null;
      state.activePattern = pb.patternIndex;
    } else if (!pb.playing) {
      lastOrderIdx = -1;
    }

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

    drawTopBar(frame, topBar, state, triggerExportWav, triggerExportWebScore);
    drawSidebar(frame, sidebarRect, state);
    drawPianoRoll(frame, pianoRect, state);
    drawArranger(frame, arrangerArea, state);
    drawFooter(frame, footerBar, state);

    drawActiveDialog(frame, state);
  };

  const selectChannel = (chId: ChannelId): void => {
    state.activeChannel = chId;
    state.lastWrittenStep = null;
    state.penRelation = "auto";
    state.rhythmRestAnchor = null;
    if (chId === 3 && state.inputMode === "rhythm") {
      state.inputMode = "pen";
    }
    focusChannelRegister(state);
    const cur = state.song.channels[chId];
    setStatus(state, `CH${chId + 1} ${cur.name} (${state.synth.describeChannelPatch(chId)})`, "info");
  };

  const doRiffGenerate = (): void => {
    const pattern = getActivePattern(state);
    state.undo.push(state.song);
    const generated = generateChannelRiff(state.song, state.activeChannel, pattern.steps);
    pattern.notes[state.activeChannel] = generated;
    state.lastWrittenStep = null;
    state.penRelation = "auto";
    focusChannelRegister(state);
    if (generated[0]) {
      state.synth.triggerPreview(state.activeChannel, generated[0].pitch, generated[0].length);
    }
    setStatus(
      state,
      `Generated ${state.song.channels[state.activeChannel].name} riff (${generated.length} notes) — Ctrl+Z to undo`,
      "ok",
    );
  };

  const setPrefixRelation = (rel: PitchRelation): void => {
    state.penRelation = state.penRelation === rel ? "auto" : rel;
    announcePitchRelation(state);
  };

  const keys = (key: Key, frame: Frame): boolean => {
    const hadDrag = state.noteDrag !== null;
    const handled = handleKey(key, frame);
    if (state.repitch) currentRepitch(state);
    if (state.scoreSelection && !scoreSelectionIsCurrent()) state.scoreSelection = null;
    if (state.rhythmRestAnchor && currentRhythmRestAnchor() === undefined) state.rhythmRestAnchor = null;
    const guard = state.penCapacityAt;
    if (guard && (guard.pattern !== state.activePattern || guard.step !== state.cursorStep)) {
      state.penCapacityAt = null;
    }
    return handled || (hadDrag && state.noteDrag === null);
  };

  const handleKey = (key: Key, _frame: Frame): boolean => {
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

    // 2. Universal Ctrl+ shortcuts
    if (matchesShortcut(key, "ctrl+u")) {
      toggleRepitch(state);
      return true;
    }
    if (matchesShortcut(key, "ctrl+s")) {
      saveCurrentSong();
      return true;
    }
    if (matchesShortcut(key, "ctrl+z")) {
      undoEdit();
      return true;
    }
    if (matchesShortcut(key, "ctrl+y")) {
      redoEdit();
      return true;
    }
    if (matchesShortcut(key, "ctrl+i")) {
      state.dialog = "chip";
      return true;
    }
    if (matchesShortcut(key, "ctrl+m")) {
      openMmlDialog();
      return true;
    }
    if (matchesShortcut(key, "ctrl+r")) {
      if (state.inputMode === "repitch") return true;
      doRiffGenerate();
      return true;
    }
    if (matchesShortcut(key, "ctrl+o")) {
      openSongsDialog();
      return true;
    }
    if (matchesShortcut(key, "ctrl+k")) {
      state.dialog = "scale";
      return true;
    }
    if (matchesShortcut(key, "ctrl+n")) {
      state.renameDraft = state.song.title;
      state.dialog = "rename";
      return true;
    }
    if (matchesShortcut(key, "ctrl+e")) {
      triggerExportWav();
      return true;
    }
    if (matchesShortcut(key, "ctrl+f")) {
      triggerExportWebScore();
      return true;
    }
    if (matchesShortcut(key, "ctrl+w")) {
      cycleChannelStyle(state);
      return true;
    }
    if (matchesShortcut(key, "ctrl+d")) {
      cycleChannelDuty(state);
      return true;
    }
    if (matchesShortcut(key, "ctrl+g")) {
      state.showGhostNotes = !state.showGhostNotes;
      setStatus(state, `Ghost notes ${state.showGhostNotes ? "ON" : "OFF"}`, "info");
      return true;
    }
    if (matchesShortcut(key, "ctrl+l")) {
      state.scaleLock = !state.scaleLock;
      focusChannelRegister(state);
      setStatus(state, state.scaleLock ? "Scale Lock ON" : "Chromatic view", "info");
      return true;
    }
    if (matchesShortcut(key, "ctrl+p")) {
      state.playMode = state.playMode === "song" ? "pattern" : "song";
      state.synth.setPlayMode(state.playMode);
      state.orderPageAnchor = null;
      setStatus(
        state,
        state.playMode === "song" ? "Song Mode (full arrangement)" : "Pattern Loop Mode",
        "info",
      );
      return true;
    }
    if (matchesShortcut(key, "ctrl+a")) {
      appendOrderPattern(state);
      return true;
    }
    if (matchesShortcut(key, "ctrl+t")) {
      addPattern(state);
      return true;
    }
    if (matchesShortcut(key, "ctrl+b")) {
      duplicatePreviousPattern(state);
      return true;
    }
    if (matchesShortcut(key, "ctrl+left") || matchesShortcut(key, "ctrl+right")) {
      const direction = key.name === "left" ? -1 : 1;
      jumpToOrderSlot(state, state.synth.getPlaybackState().orderIndex + direction);
      return true;
    }
    if (matchesShortcut(key, "ctrl+q") || matchesShortcut(key, "ctrl+c") || matchesShortcut(key, "ctrl+x")) {
      requestQuit();
      return true;
    }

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
    if (key.name === "f1") {
      selectChannel(0);
      return true;
    }
    if (key.name === "f2") {
      selectChannel(1);
      return true;
    }
    if (key.name === "f3") {
      selectChannel(2);
      return true;
    }
    if (key.name === "f4") {
      selectChannel(3);
      return true;
    }

    if (key.name === "tab") {
      const delta = key.shift ? 3 : 1;
      selectChannel(((state.activeChannel + delta) % 4) as ChannelId);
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
          const lbl = cur.kind === "rest" ? status.rest : midiToName(cur.pitch);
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
          const lbl = cur.kind === "rest" ? status.rest : midiToName(cur.pitch);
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
          setStatus(state, `Placed ${label} @ step ${state.cursorStep + 1}`, "ok");
        } else {
          setStatus(state, `Removed note @ step ${state.cursorStep + 1}`, "info");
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
          const lbl = cur.kind === "rest" ? status.rest : midiToName(cur.pitch);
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
          setStatus(state, "Note erased", "info");
        }
      }
      return true;
    }

    if (key.name !== "char") return false;
    const ch = key.text;

    // 4. Universal single-char keys
    if (ch === " ") {
      if (state.synth.getPlaybackState().playing) {
        state.synth.stop(false);
        setStatus(state, "Paused", "info");
      } else {
        state.synth.start(false);
        setStatus(
          state,
          `Playing ${state.playMode === "song" ? "Song" : getActivePattern(state).id} (${state.song.bpm} BPM · ${chipEngineInfo(state.song.chip).shortName})`,
          "ok",
        );
      }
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
      leaveRepitch(state);
      state.inputMode = state.inputMode === "grid" ? "pen" : "grid";
      setStatus(
        state,
        state.inputMode === "pen" ? status.pitchReady : status.gridReady,
        "info",
      );
      return true;
    }

    if (ch === "[" && !key.alt) {
      state.activePattern =
        (state.activePattern - 1 + state.song.patterns.length) % state.song.patterns.length;
      state.patternPageAnchor = null;
      state.synth.setActivePattern(state.activePattern);
      state.lastWrittenStep = null;
      state.penRelation = "auto";
      const p = getActivePattern(state);
      setStatus(state, `Pattern ${p.id}: ${p.name}`, "info");
      return true;
    }
    if (ch === "]" && !key.alt) {
      state.activePattern = (state.activePattern + 1) % state.song.patterns.length;
      state.patternPageAnchor = null;
      state.synth.setActivePattern(state.activePattern);
      state.cursorStep = 0;
      state.lastWrittenStep = null;
      state.penRelation = "auto";
      const p = getActivePattern(state);
      setStatus(state, `Pattern ${p.id}: ${p.name} (step 1 ready)`, "info");
      return true;
    }

    if (ch === "(") {
      state.song.bpm = clamp(state.song.bpm - 4, 60, 240);
      setStatus(state, `Tempo: ${state.song.bpm} BPM`, "info");
      return true;
    }
    if (ch === ")") {
      state.song.bpm = clamp(state.song.bpm + 4, 60, 240);
      setStatus(state, `Tempo: ${state.song.bpm} BPM`, "info");
      return true;
    }

    // 4.5. RHYTHM MODE (<박자 모드>: q/a/s/d/f + Shift/Option 점음표로 기존 음열에 리듬 찍기!)
    if (state.inputMode === "rhythm" && state.activeChannel !== 3) {
      if (MAC_OPTION_DURATION_MAP[ch] !== undefined) {
        return stampRhythmKey(MAC_OPTION_DURATION_MAP[ch], true);
      }
      const lowerCh = ch.toLowerCase();
      if (DURATION_BY_KEY.has(lowerCh)) {
        const isDotted = key.alt || key.shift || ch !== lowerCh;
        return stampRhythmKey(lowerCh, isDotted);
      }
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
          if (!(err instanceof RhythmOverflowError)) throw err;
          setStatus(state, status.rhythmOverflow(err.message), "warn");
          return true;
        }
        if (moved) {
          state.undo.push(before);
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
      if (ch === "i" || ch === "I") {
        state.dialog = "chip";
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
      if (ch === "p" || ch === "P") {
        state.playMode = state.playMode === "song" ? "pattern" : "song";
        state.synth.setPlayMode(state.playMode);
        setStatus(state, state.playMode === "song" ? "Song Mode" : "Pattern Loop Mode", "info");
        return true;
      }
      if (ch === "u" || ch === "U") {
        if (ch === "u" ? undoEdit() : redoEdit()) {
          focusRhythmNote(state.rhythmNoteIndex, false);
        }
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
        if (ch === "i" || ch === "I") {
          state.dialog = "chip";
          return true;
        }
        if (ch === "g" || ch === "G") {
          cycleChannelStyle(state);
          return true;
        }
        if (ch === "p" || ch === "P") {
          state.playMode = state.playMode === "song" ? "pattern" : "song";
          state.synth.setPlayMode(state.playMode);
          setStatus(state, state.playMode === "song" ? "Song Mode" : "Pattern Loop Mode", "info");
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
      if (MAC_OPTION_DURATION_MAP[ch] !== undefined) {
        return applyDurationKey(state, MAC_OPTION_DURATION_MAP[ch], true);
      }
      const lowerCh = ch.toLowerCase();
      if (DURATION_BY_KEY.has(lowerCh)) {
        const isDotted = key.alt || key.shift || ch !== lowerCh;
        return applyDurationKey(state, lowerCh, isDotted);
      }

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
      if (ch === "i" || ch === "I") {
        state.dialog = "chip";
        return true;
      }
      if (ch === "g" || ch === "G") {
        cycleChannelStyle(state);
        return true;
      }
      if (ch === "j" || ch === "J") {
        const pitch = rows[state.cursorRow];
        if (pitch !== undefined) {
          state.synth.triggerPreview(state.activeChannel, pitch, state.defaultNoteLen);
          setStatus(state, `Audition: ${midiToName(pitch)}`, "info");
        }
        return true;
      }
      if (ch === "m") {
        const cur = state.song.channels[state.activeChannel];
        cur.muted = !cur.muted;
        setStatus(state, `${cur.name} ${cur.muted ? "muted" : "unmuted"}`, "info");
        return true;
      }
      if (ch === "M") {
        const cur = state.song.channels[state.activeChannel];
        cur.solo = !cur.solo;
        setStatus(state, `${cur.name} solo ${cur.solo ? "ON" : "OFF"}`, "info");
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
      if (ch === "l" || ch === "L") {
        state.scaleLock = !state.scaleLock;
        focusChannelRegister(state);
        setStatus(state, state.scaleLock ? "Scale Lock ON" : "Chromatic view", "info");
        return true;
      }
      if (ch === "p" || ch === "P") {
        state.playMode = state.playMode === "song" ? "pattern" : "song";
        state.synth.setPlayMode(state.playMode);
        setStatus(state, state.playMode === "song" ? "Song Mode" : "Pattern Loop Mode", "info");
        return true;
      }
      if (ch === "n" || ch === "N") {
        state.renameDraft = state.song.title;
        state.dialog = "rename";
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

    // 6. GRID MODE (classic 2D Piano Roll cursor shortcuts)
    if (ch === "x") {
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
          state.synth.triggerPreview(state.activeChannel, pitch, state.defaultNoteLen);
        }
      }
      return true;
    }
    if (ch === "j" || ch === "J") {
      const pitch = rows[state.cursorRow];
      if (pitch !== undefined) {
        state.synth.triggerPreview(state.activeChannel, pitch, state.defaultNoteLen);
        const label =
          state.activeChannel === 3 ? DRUM_LANES[pitch]?.name ?? "Drum" : midiToName(pitch);
        setStatus(state, `Audition: ${label}`, "info");
      }
      return true;
    }
    if (ch === "1" || ch === "2" || ch === "3" || ch === "4") {
      selectChannel((parseInt(ch, 10) - 1) as ChannelId);
      return true;
    }
    if (ch === "m" || ch === "M") {
      const cur = state.song.channels[state.activeChannel];
      cur.muted = !cur.muted;
      setStatus(state, `${cur.name} ${cur.muted ? "muted" : "unmuted"}`, "info");
      return true;
    }
    if (ch === "s" || ch === "S") {
      const cur = state.song.channels[state.activeChannel];
      cur.solo = !cur.solo;
      setStatus(state, `${cur.name} solo ${cur.solo ? "ON" : "OFF"}`, "info");
      return true;
    }
    if (ch === "," || ch === "<" || ch === "." || ch === ">") {
      const delta = ch === "," || ch === "<" ? -1 : 1;
      const pitch = rows[state.cursorRow];
      if (pitch !== undefined) {
        const existing = findNoteAt(pattern.notes[state.activeChannel], state.cursorStep, pitch);
        if (existing) {
          state.undo.push(state.song);
          const updated = adjustNoteLength(
            pattern,
            state.activeChannel,
            state.cursorStep,
            pitch,
            delta,
          );
          if (updated) {
            state.defaultNoteLen = updated.length;
            setStatus(state, `Note length → ${updated.length} steps`, "info");
            return true;
          }
        }
      }
      state.defaultNoteLen = clamp(state.defaultNoteLen + delta, 1, 16);
      setStatus(state, `Default note length → ${state.defaultNoteLen} steps`, "info");
      return true;
    }
    if (ch === "i" || ch === "I") {
      state.dialog = "chip";
      return true;
    }
    if (ch === "w" || ch === "W") {
      cycleChannelStyle(state);
      return true;
    }
    if (ch === "d" || ch === "D") {
      cycleChannelDuty(state);
      return true;
    }
    if (ch === "-" || ch === "_") {
      state.song.bpm = clamp(state.song.bpm - 4, 60, 240);
      setStatus(state, `Tempo: ${state.song.bpm} BPM`, "info");
      return true;
    }
    if (ch === "+" || ch === "=") {
      state.song.bpm = clamp(state.song.bpm + 4, 60, 240);
      setStatus(state, `Tempo: ${state.song.bpm} BPM`, "info");
      return true;
    }
    if (ch === "p" || ch === "P") {
      state.playMode = state.playMode === "song" ? "pattern" : "song";
      state.synth.setPlayMode(state.playMode);
      setStatus(
        state,
        state.playMode === "song" ? "Song Mode (full arrangement)" : "Pattern Loop Mode",
        "info",
      );
      return true;
    }
    if (ch === "a") {
      appendOrderPattern(state);
      return true;
    }
    if (ch === "A") {
      removeOrderSlot(state, state.song.order.length - 1);
      return true;
    }
    if (ch === "c") {
      const nextIdx = (state.activePattern + 1) % state.song.patterns.length;
      state.undo.push(state.song);
      const src = getActivePattern(state);
      const dst = state.song.patterns[nextIdx];
      dst.notes = structuredClone(src.notes);
      dst.name = `${src.name} var`;
      state.activePattern = nextIdx;
      state.patternPageAnchor = null;
      state.synth.setActivePattern(nextIdx);
      setStatus(state, `Cloned ${src.id} → ${dst.id}`, "ok");
      return true;
    }
    if (ch === "C") {
      state.undo.push(state.song);
      pattern.notes[state.activeChannel] = [];
      setStatus(state, `Cleared ${state.song.channels[state.activeChannel].name} in ${pattern.id}`, "info");
      return true;
    }
    if (ch === "r" || ch === "R") {
      doRiffGenerate();
      return true;
    }
    if (ch === "l" || ch === "L") {
      state.scaleLock = !state.scaleLock;
      focusChannelRegister(state);
      setStatus(state, state.scaleLock ? "Scale Lock ON" : "Chromatic view", "info");
      return true;
    }
    if (ch === "g" || ch === "G") {
      state.showGhostNotes = !state.showGhostNotes;
      setStatus(state, `Ghost notes ${state.showGhostNotes ? "ON" : "OFF"}`, "info");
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
    if (ch === "o" || ch === "O") {
      openSongsDialog();
      return true;
    }
    if (ch === "k" || ch === "K") {
      state.dialog = "scale";
      return true;
    }
    if (ch === "n" || ch === "N") {
      state.renameDraft = state.song.title;
      state.dialog = "rename";
      return true;
    }
    if (ch === "e" || ch === "E") {
      triggerExportWav();
      return true;
    }

    return false;
  };

  return {
    state,
    options: {
      view,
      keys,
      mouse: true,
      theme: CHIP1_THEME,
    },
    initChip: async () => {
      const id = await synth.setChipEngine(state.song.chip ?? "nes");
      frameRef?.redraw();
      return id;
    },
    startAudio: () => audio.startStream(),
    requestQuit,
    dispose: () => {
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
