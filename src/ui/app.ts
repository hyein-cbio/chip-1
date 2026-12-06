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
} from "tui";
import { AudioEngine } from "../audio/engine.ts";
import { ChipSynth } from "../audio/synth.ts";
import { exportSongToWavWithChip } from "../audio/wav.ts";
import { exportSongToWebScore } from "../export/webScore.ts";
import { generateChannelRiff } from "../model/generator.ts";
import {
  channelToMml,
  DURATION_OPTIONS,
  durationSymbol,
  formatRelativeDegree,
  MAC_OPTION_DEGREE_MAP,
  MAC_OPTION_DURATION_MAP,
  midiToRelativeDegree,
  type PitchRelation,
  resolveRelativeDegreePitch,
  SHIFT_DEGREE_MAP,
  toggleDottedDuration,
} from "../model/notation.ts";
import { createOverworldQuest } from "../model/presets.ts";
import {
  adjustNoteLength,
  findNoteAt,
  listSavedSongs,
  saveRecoveryCopy,
  saveSongToFile,
  toggleNoteInPattern,
  UndoStack,
} from "../model/project.ts";
import {
  findGlobalEventIndex,
  findPrecedingGlobalPitch,
  flattenChannelEvents,
  insertRestBeforeEvent,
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
  MAX_PATTERNS,
  MELODIC_STYLES,
  PULSE_DUTIES,
  type Song,
} from "../model/types.ts";
import { drawArranger } from "./arranger.ts";
import { drawActiveDialog } from "./dialogs.ts";
import { drawPianoRoll } from "./pianoRoll.ts";
import { drawSidebar } from "./sidebar.ts";
import {
  type AppState,
  focusChannelRegister,
  getActivePattern,
  getChannelRows,
  isSongDirty,
  scrollPianoRoll,
  setStatus,
  syncCursorRowToPitch,
} from "./state.ts";
import { CHIP1_THEME, COLORS, hitTest, hitTestScroll } from "./theme.ts";

export interface Chip1AppConfig {
  initialSong?: Song;
  initialSongPath?: string | null;
  headlessAudio?: boolean;
  exportDir?: string;
  saveDir?: string;
  onQuit?: () => void;
}

export interface Chip1Controller {
  state: AppState;
  options: AppOptions;
  initChip: () => Promise<ChipEngineId>;
  startAudio: () => void;
  dispose: () => void;
  isDirty: () => boolean;
  saveRecovery: () => string | null;
}

const DRUM_PEN_KEY_MAP: Record<string, number> = Object.fromEntries(
  DRUM_LANES.map((d) => [d.penKey.toLowerCase(), d.id]),
);

const DURATION_BY_KEY = new Map(DURATION_OPTIONS.map((d) => [d.key, d]));

function relationKorean(rel: PitchRelation): string {
  switch (rel) {
    case "up":
      return "↗ 올라감";
    case "down":
      return "↘ 내려감";
    case "same":
      return "＝ 같음";
    default:
      return "기본 (상식적 관계)";
  }
}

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

  const titleText = state.song.title.slice(0, 18);
  text(frame, x, y, titleText, { fg: COLORS.textMain, bg: COLORS.bgHeader, bold: true });
  state.hitRegions.push({
    rect: { x, y, columns: Math.max(4, titleText.length), rows: 1 },
    onClick: () => {
      state.renameDraft = state.song.title;
      state.dialog = "rename";
    },
  });
  x += titleText.length + 2;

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

  const statusPart = ` ${state.statusText} `;
  text(
    frame,
    rect.x,
    y,
    statusPart,
    { fg: statusColor, bg: COLORS.bgHeader, bold: state.statusKind !== "info" },
    rect,
  );

  const hints =
    state.inputMode === "rhythm"
      ? "Space Play · qasdf(⇧/⌥점) 박자찍기 · ←→이동 · 0쉼 삽입 · B음정모드 · ^C종료"
      : state.inputMode === "pen"
        ? "Space Play · 1-7음/0쉼(⇧♯⌥♭) · B박자모드 · qasdf박자 · ⌥↑↓조성 · ^C종료"
        : "Space Play · Enter Note · 1-4 Ch · ⌥↑↓ Key · I Chip · V 음정 · B 박자 · ^C Quit";
  const hx = rect.x + rect.columns - hints.length - 1;
  if (hx > rect.x + statusPart.length + 1) {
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
      `마지막 패턴(P${MAX_PATTERNS})이 가득 찼습니다 — 덮어쓰려면 커서를 옮기거나 Backspace로 지우세요`,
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

  // Remember where a fresh pitch phrase started so pressing B rewinds straight to its Note #1!
  if (step === 0 && prevMidi === null) {
    state.phraseStartPattern = state.activePattern;
  }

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

  if (!state.song.order.includes(state.activePattern)) {
    state.song.order.push(state.activePattern);
  }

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
      state.synth.setActivePattern(nextPatIdx);
      state.cursorStep = 0;
      flowNote = ` → ${state.song.patterns[nextPatIdx].id} (B: 박자모드)`;
    } else {
      state.cursorStep = step;
      state.penCapacityAt = { pattern: state.activePattern, step };
      flowNote = ` · P${MAX_PATTERNS} 끝 (최대 ${MAX_PATTERNS}패턴)`;
    }
  } else {
    state.cursorStep = step + len;
  }

  const degLabel = formatRelativeDegree(degree, accidental);
  const relBadge = relUsed === "auto" ? "" : ` (${relationKorean(relUsed)})`;
  setStatus(
    state,
    `✎ ${durationSymbol(len)}${degLabel} → ${midiToName(pitch)}${relBadge}${flowNote}`,
    "ok",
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
    setStatus(state, `다음 음 관계 → ${relationKorean(state.penRelation)}`, "info");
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
    `✎ 관계 수정 (${relationKorean(relation)}) → ${formatRelativeDegree(degree, accidental)} (${midiToName(nextPitch)})`,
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
  const label =
    dotted && opt.dottedSteps === opt.steps
      ? `${opt.symbol} ${opt.beatsLabel}박 (최소 1스텝)`
      : `${durationSymbol(steps)} ${dotted ? `점 ${opt.beatsLabel}박 (×1.5)` : `${opt.beatsLabel}박`} (${steps} steps)`;
  setStatus(state, `✎ 박자 → ${label}`, "info");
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
    setStatus(state, "먼저 음을 입력한 뒤 T로 붙임줄을 적용하세요", "info");
    return false;
  }

  const maxLen = pattern.steps - target.step;
  if (target.length >= maxLen) {
    setStatus(state, "이미 마디 끝까지 이어진 음입니다", "info");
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
    `✎ 붙임줄 → ${midiToName(target.pitch)} (${durationSymbol(target.length)}, ${target.length} steps)`,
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
    setStatus(state, `✎ 지움 ${midiToName(removed.pitch)} → step ${removed.step + 1}`, "info");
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
    onTick: () => {
      if (frameRef && synth.isActiveSound()) {
        frameRef.redraw();
      }
    },
  });

  const state: AppState = {
    song: initialSong,
    synth,
    audio,
    undo: new UndoStack(50),
    inputMode: "pen",
    activeChannel: 0,
    activePattern: 0,
    playMode: "pattern",
    scaleLock: true,
    showGhostNotes: true,
    cursorStep: 0,
    cursorRow: 4,
    scrollRow: 0,
    pianoGridRows: 0,
    needsRegisterCenter: true,
    defaultNoteLen: 2, // 반박자 (a)
    penOctave: 5,
    penRefMidi: 72,
    penRelation: "auto",
    phraseStartPattern: 0,
    rhythmNoteIndex: 0,
    lastWrittenStep: null,
    lastWrittenPitch: null,
    dialog: null,
    renameDraft: initialSong.title,
    mmlDraft: "",
    mmlOriginal: "",
    savedSongFiles: [],
    saveDir: config.saveDir,
    songPath: config.initialSongPath ?? null,
    savedSnapshot: JSON.stringify(initialSong),
    pendingAction: null,
    penCapacityAt: null,
    statusText: "✎ 음정 모드: 1-7 음 · 0 쉼표 → B로 박자 모드 → q/a/s/d/f(⇧/⌥점) 리듬 찍기!",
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
    state.song = song;
    synth.setSong(song);
    state.activePattern = Math.max(0, Math.min(song.patterns.length - 1, state.activePattern));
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
    applySong(prev);
    setStatus(state, "Undo", "info");
    return true;
  };

  const redoEdit = (): boolean => {
    const next = state.undo.redo(state.song);
    if (!next) {
      setStatus(state, "Nothing to redo", "info");
      return false;
    }
    applySong(next);
    setStatus(state, "Redo", "info");
    return true;
  };

  const saveCurrentSong = (): string | null => {
    try {
      const saved = saveSongToFile(state.song, config.saveDir, state.songPath);
      state.songPath = saved;
      state.savedSnapshot = JSON.stringify(state.song);
      setStatus(state, `Saved ${path.basename(saved)}`, "ok");
      return saved;
    } catch (err) {
      setStatus(
        state,
        `Save failed: ${err instanceof Error ? err.message : String(err)}`,
        "warn",
      );
      return null;
    }
  };

  const guardUnsaved = (label: string, run: () => void): void => {
    if (!isSongDirty(state)) {
      run();
      return;
    }
    state.pendingAction = { label, run };
    state.dialog = "unsaved";
  };

  const requestQuit = (): void => {
    guardUnsaved("quit", () => state.onQuit?.());
  };

  const openSong = (song: Song, filePath: string | null): void => {
    guardUnsaved("open", () => {
      state.undo.push(state.song);
      state.song = song;
      state.songPath = filePath;
      state.savedSnapshot = JSON.stringify(song);
      state.activePattern = 0;
      state.cursorStep = 0;
      state.lastWrittenStep = null;
      state.penCapacityAt = null;
      state.synth.setSong(song);
      state.synth.setActivePattern(0);
      state.synth.resetToStart();
      focusChannelRegister(state);
      loadChipEngine(song.chip, false);
      setStatus(state, `Loaded "${song.title}" — press Space to play!`, "ok");
    });
  };

  const openSongsDialog = (): void => {
    state.savedSongFiles = listSavedSongs(config.saveDir);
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

  const triggerExportWav = (): void => {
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
        frameRef?.redraw();
      })
      .catch((err) => {
        setStatus(
          state,
          `WAV export failed: ${err instanceof Error ? err.message : String(err)}`,
          "warn",
        );
        frameRef?.redraw();
      });
  };

  const triggerExportWebScore = (): void => {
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
        frameRef?.redraw();
      })
      .catch((err) => {
        setStatus(
          state,
          `Score export failed: ${err instanceof Error ? err.message : String(err)}`,
          "warn",
        );
        frameRef?.redraw();
      });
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
      `조성 전조 (${dir} 반음) → ${keyScaleLabel(state.song.rootNote, state.song.scale)}`,
      "ok",
    );
  };

  const focusRhythmNote = (eventIndex: number, audition = true): boolean => {
    const all = flattenChannelEvents(state.song, state.activeChannel);
    if (all.length === 0) return false;
    const idx = clamp(eventIndex, 0, all.length - 1);
    const ev = all[idx];
    const patIdx = Math.min(state.song.patterns.length - 1, Math.floor(ev.globalStep / 16));
    const localStep = ev.globalStep - patIdx * 16;
    state.rhythmNoteIndex = idx;
    state.activePattern = patIdx;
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

  const toggleRhythmMode = (): void => {
    if (state.activeChannel === 3) {
      setStatus(state, "드럼 채널은 1-7 / K S C T H O L X / 0(쉼표)로 직접 입력합니다", "info");
      return;
    }
    if (state.inputMode === "rhythm") {
      state.inputMode = "pen";
      state.phraseStartPattern = state.activePattern;
      setStatus(state, "✎ 음정 모드: 1-7 음 · 0 쉼표 (B: 박자 모드)", "info");
      return;
    }
    const all = flattenChannelEvents(state.song, state.activeChannel);
    if (all.length === 0) {
      setStatus(state, "먼저 음정 모드에서 1~7로 음을 입력한 뒤 B로 박자를 찍으세요!", "warn");
      return;
    }
    state.inputMode = "rhythm";
    const startPat =
      state.song.patterns[state.phraseStartPattern]?.notes[state.activeChannel]?.length
        ? state.phraseStartPattern
        : state.song.patterns[state.activePattern]?.notes[state.activeChannel]?.length
          ? state.activePattern
          : 0;
    const firstIdx = findGlobalEventIndex(state.song, state.activeChannel, startPat, 0);
    focusRhythmNote(Math.max(0, firstIdx), true);
    const cur = all[state.rhythmNoteIndex];
    const curLabel = cur.kind === "rest" ? "쉼표(0)" : midiToName(cur.pitch);
    setStatus(
      state,
      `♫ 박자 모드 (#${state.rhythmNoteIndex + 1}/${all.length} · ${curLabel}): q/a/s/d/f (⇧/⌥점)으로 박자 찍기!`,
      "ok",
    );
  };

  const stampRhythmKey = (baseKey: string, dotted: boolean): boolean => {
    const opt = DURATION_BY_KEY.get(baseKey);
    if (!opt) return false;
    const steps = dotted ? opt.dottedSteps : opt.steps;
    state.defaultNoteLen = steps;
    const before = cloneSong(state.song);

    let res: ReturnType<typeof stampRhythmOnEvent>;
    try {
      res = stampRhythmOnEvent(state.song, state.activeChannel, state.rhythmNoteIndex, steps);
    } catch (err) {
      if (!(err instanceof RhythmOverflowError)) throw err;
      setStatus(state, `♫ 적용 안 함: ${err.message}`, "warn");
      return true;
    }
    if (!res) {
      setStatus(state, "편집할 음/쉼표가 없습니다", "warn");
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
    state.rhythmNoteIndex = res.nextIndex;
    state.activePattern = res.nextPatternIndex;
    state.synth.setActivePattern(res.nextPatternIndex);
    state.cursorStep = res.nextStep;
    const allAfter = flattenChannelEvents(state.song, state.activeChannel);
    const nextEv = allAfter[state.rhythmNoteIndex];
    if (nextEv && nextEv.kind === "note") {
      syncCursorRowToPitch(state, nextEv.pitch);
    }

    const itemName = res.stampedKind === "rest" ? "쉼표(0)" : midiToName(res.stampedPitch);
    const durLabel = `${durationSymbol(res.stampedLength)}${dotted ? `점${opt.beatsLabel}` : opt.beatsLabel}박`;
    if (finished) {
      setStatus(
        state,
        `♫ 마지막 #${res.totalEvents}/${res.totalEvents} (${itemName} → ${durLabel}) 완료! Space로 재생!`,
        "ok",
      );
    } else {
      const nextPatId = state.song.patterns[res.nextPatternIndex]?.id ?? "P1";
      const nextTag = nextEv?.kind === "rest" ? "쉼표(0)" : nextEv ? midiToName(nextEv.pitch) : "";
      setStatus(
        state,
        `♫ #${res.appliedIndex + 1}/${res.totalEvents} ${itemName}→${durLabel} · 다음 #${res.nextIndex + 1} ${nextTag} (${nextPatId})`,
        "ok",
      );
    }
    return true;
  };

  state.selectChip = selectChip;
  state.openMmlDialog = openMmlDialog;
  state.transposeKey = transposeKey;
  state.toggleRhythmMode = toggleRhythmMode;
  state.requestQuit = requestQuit;
  state.openSongsDialog = openSongsDialog;
  state.openSong = openSong;
  state.saveSong = saveCurrentSong;

  focusChannelRegister(state);
  let lastOrderIdx = -1;

  const view = (frame: Frame): void => {
    frameRef = frame;
    state.hitRegions.length = 0;

    const pb = state.synth.getPlaybackState();
    if (pb.playing && state.playMode === "song" && pb.orderIndex !== lastOrderIdx) {
      lastOrderIdx = pb.orderIndex;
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
      [1, -1, 3, 1],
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
    state.phraseStartPattern = state.activePattern;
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
    setStatus(state, `다음 음 관계 → ${relationKorean(state.penRelation)}`, "info");
  };

  const keys = (key: Key, frame: Frame): boolean => {
    const handled = handleKey(key, frame);
    const guard = state.penCapacityAt;
    if (guard && (guard.pattern !== state.activePattern || guard.step !== state.cursorStep)) {
      state.penCapacityAt = null;
    }
    return handled;
  };

  const handleKey = (key: Key, _frame: Frame): boolean => {
    // 1. Mouse events
    if (key.name === "mouse" && key.mouse) {
      const m = key.mouse;
      if (m.action === "press" && (m.button === "left" || m.button === "right" || m.button === "middle")) {
        const target = hitTest(state.hitRegions, m.x, m.y);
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

    // 2. Universal Ctrl+ shortcuts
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
      setStatus(
        state,
        state.playMode === "song" ? "Song Mode (full arrangement)" : "Pattern Loop Mode",
        "info",
      );
      return true;
    }
    if (matchesShortcut(key, "ctrl+a")) {
      if (state.song.order.length < 32) {
        state.undo.push(state.song);
        state.song.order.push(state.activePattern);
        setStatus(state, `Added P${state.activePattern + 1} to Song Order`, "ok");
      }
      return true;
    }
    if (matchesShortcut(key, "ctrl+q") || matchesShortcut(key, "ctrl+c") || matchesShortcut(key, "ctrl+x")) {
      requestQuit();
      return true;
    }

    // Esc when no dialog is open: quick exit hint or Esc twice to quit safely
    if (key.name === "escape" && !state.dialog) {
      if (state.penRelation !== "auto") {
        state.penRelation = "auto";
        setStatus(state, "관계 초기화 (종료하려면 Ctrl+C 또는 상단 [×] 클릭)", "info");
        return true;
      }
      setStatus(state, "종료: Ctrl+C 또는 상단 우측 [×] 클릭 (Ctrl+X도 가능)", "warn");
      return true;
    }

    // 3. Function & Navigation Keys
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

    const pattern = getActivePattern(state);
    const rows = getChannelRows(state);

    if (key.name === "tab") {
      const delta = key.shift ? 3 : 1;
      selectChannel(((state.activeChannel + delta) % 4) as ChannelId);
      return true;
    }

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
          const lbl = cur.kind === "rest" ? "쉼표(0)" : midiToName(cur.pitch);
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
          const lbl = cur.kind === "rest" ? "쉼표(0)" : midiToName(cur.pitch);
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
        setStatus(state, "♫ 첫 항목 (#1)으로 이동", "info");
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
        setStatus(state, `♫ 마지막 항목 (#${all.length})으로 이동`, "info");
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
          const lbl = cur.kind === "rest" ? "쉼표(0)" : midiToName(cur.pitch);
          setStatus(state, `♫ 이전 항목 #${state.rhythmNoteIndex + 1}/${all.length} (${lbl}) 다시 찍기`, "info");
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
      state.inputMode = state.inputMode === "grid" ? "pen" : "grid";
      if (state.inputMode === "pen") state.phraseStartPattern = state.activePattern;
      setStatus(
        state,
        state.inputMode === "pen"
          ? "✎ 음정 모드: 1-7 상대음(⇧♯ ⌥♭) · B 박자모드 · q/a/s/d/f 박자(⇧/⌥점)"
          : "⊞ GRID: 화살표+Enter · 1-4 채널 · 단일키 단축키",
        "info",
      );
      return true;
    }

    if (ch === "[" && !key.alt) {
      state.activePattern =
        (state.activePattern - 1 + state.song.patterns.length) % state.song.patterns.length;
      state.synth.setActivePattern(state.activePattern);
      state.lastWrittenStep = null;
      state.penRelation = "auto";
      const p = getActivePattern(state);
      setStatus(state, `Pattern ${p.id}: ${p.name}`, "info");
      return true;
    }
    if (ch === "]" && !key.alt) {
      state.activePattern = (state.activePattern + 1) % state.song.patterns.length;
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
        let moved: ReturnType<typeof insertRestBeforeEvent>;
        try {
          moved = insertRestBeforeEvent(
            state.song,
            state.activeChannel,
            state.rhythmNoteIndex,
            state.defaultNoteLen,
          );
        } catch (err) {
          if (!(err instanceof RhythmOverflowError)) throw err;
          setStatus(state, `♫ 적용 안 함: ${err.message}`, "warn");
          return true;
        }
        if (moved) {
          state.undo.push(before);
          state.activePattern = moved.patternIndex;
          state.synth.setActivePattern(moved.patternIndex);
          state.cursorStep = moved.step;
          if (moved.spannedMultiBar && state.playMode === "pattern") {
            state.playMode = "song";
            state.synth.setPlayMode("song");
          }
          setStatus(state, `♫ 쉼표(0) 삽입 (+${state.defaultNoteLen} steps)`, "ok");
        }
        return true;
      }
      if (ch >= "1" && ch <= "7") {
        setStatus(state, "♫ 박자 모드입니다! q/a/s/d/f로 박자를 찍거나 B를 눌러 음정 모드로 돌아가세요", "info");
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
          setStatus(state, `✎ 드럼 쉼표(0) → step ${state.cursorStep + 1}`, "info");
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

      // A. Flat relative degree: Option + 1..7 (Esc/Alt mode OR macOS ¡™£¢∞§¶)
      if (key.alt && ch >= "1" && ch <= "7") {
        writePenRelativeDegree(state, parseInt(ch, 10), -1);
        return true;
      }
      if (MAC_OPTION_DEGREE_MAP[ch] !== undefined) {
        writePenRelativeDegree(state, MAC_OPTION_DEGREE_MAP[ch], -1);
        return true;
      }

      // B. Sharp relative degree: Shift + 1..7 (! @ # $ % ^ & OR shift + 1..7)
      if (SHIFT_DEGREE_MAP[ch] !== undefined) {
        writePenRelativeDegree(state, SHIFT_DEGREE_MAP[ch], 1);
        return true;
      }
      if (key.shift && ch >= "1" && ch <= "7") {
        writePenRelativeDegree(state, parseInt(ch, 10), 1);
        return true;
      }

      // C. Natural relative degree: 1..7 (도 레 미 파 솔 라 시)
      if (ch >= "1" && ch <= "7") {
        writePenRelativeDegree(state, parseInt(ch, 10), 0);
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
          `✎ 점음표 토글 → ${durationSymbol(state.defaultNoteLen)} (${state.defaultNoteLen} steps)`,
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
          `✎ 쉼표 0 (${durationSymbol(restLen)}) → ${getActivePattern(state).id} step ${state.cursorStep + 1}`,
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
          `✎ 기준 옥타브 → Oct ${state.penOctave} (1 = ${midiToName(state.penRefMidi)})`,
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
          `✎ 기준 옥타브 → Oct ${state.penOctave} (1 = ${midiToName(state.penRefMidi)})`,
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
      if (state.song.order.length < 32) {
        state.undo.push(state.song);
        state.song.order.push(state.activePattern);
        setStatus(state, `Added P${state.activePattern + 1} to Song Order`, "ok");
      }
      return true;
    }
    if (ch === "A") {
      if (state.song.order.length > 1) {
        state.undo.push(state.song);
        state.song.order.pop();
        setStatus(state, "Removed last slot from Song Order", "info");
      }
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
