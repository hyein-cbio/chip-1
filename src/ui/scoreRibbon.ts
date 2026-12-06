import { type Frame, paint, type Rect, text } from "tui";
import {
  buildScoreTokens,
  DURATION_OPTIONS,
  durationSymbol,
  type PitchRelation,
  toggleDottedDuration,
} from "../model/notation.ts";
import { flattenChannelEvents } from "../model/rhythmPass.ts";
import { getActivePattern, setStatus, type AppState } from "./state.ts";
import { COLORS } from "./theme.ts";

const REL_CYCLE: readonly PitchRelation[] = ["auto", "up", "down", "same"];

function formatRelationBadge(rel: PitchRelation): { label: string; bg: `#${string}`; fg: `#${string}` } {
  switch (rel) {
    case "up":
      return { label: " ↗ 올라감 ", bg: COLORS.accentGreen, fg: COLORS.bgDeep };
    case "down":
      return { label: " ↘ 내려감 ", bg: COLORS.accentPink, fg: COLORS.bgDeep };
    case "same":
      return { label: " ＝ 같음 ", bg: COLORS.accentGold, fg: COLORS.bgDeep };
    case "auto":
    default:
      return { label: " · 기본 ", bg: COLORS.bgSelected, fg: COLORS.textDim };
  }
}

/**
 * Draws the 2-row Handwritten Relative-Score Ribbon & Left-Hand Duration Palette
 * supporting both <음정 모드 (pen)> and <박자 모드 (rhythm)>!
 */
export function drawScoreRibbon(frame: Frame, rect: Rect, state: AppState): void {
  if (rect.rows < 2 || rect.columns < 24) return;

  const pattern = getActivePattern(state);
  const ch = state.song.channels[state.activeChannel];
  const notes = pattern.notes[state.activeChannel];
  const pb = state.synth.getPlaybackState();
  const isPlayingHere = pb.playing && pb.patternIndex === state.activePattern;

  // Row 0: Mode badge + Live Relative Score Ribbon + Relation / Note# + MML button
  const row0Y = rect.y;
  paint(frame, { x: rect.x, y: row0Y, columns: rect.columns, rows: 1 }, { bg: COLORS.bgPanel });

  let x = rect.x + 1;
  const maxRight = rect.x + rect.columns - 1;

  const modeBadge =
    state.inputMode === "rhythm"
      ? " ♫ 박자 "
      : state.inputMode === "pen"
        ? " ✎ 음정 "
        : " ⊞ GRID ";
  const modeBg =
    state.inputMode === "rhythm"
      ? COLORS.accentGold
      : state.inputMode === "pen"
        ? COLORS.accentCyan
        : COLORS.accentPurple;

  text(frame, x, row0Y, modeBadge, {
    fg: COLORS.bgDeep,
    bg: modeBg,
    bold: true,
  });
  const modeBadgeWidth = state.inputMode === "grid" ? 8 : 9;
  state.hitRegions.push({
    rect: { x, y: row0Y, columns: modeBadgeWidth, rows: 1 },
    onClick: () => {
      if (state.activeChannel !== 3) {
        state.toggleRhythmMode?.();
      } else {
        state.inputMode = state.inputMode === "pen" ? "grid" : "pen";
      }
    },
  });
  x += modeBadgeWidth + 1;

  text(frame, x, row0Y, "│", { fg: COLORS.border, bg: COLORS.bgPanel });
  x += 2;

  const isRhythm = state.inputMode === "rhythm" && state.activeChannel !== 3;
  const allChNotes = isRhythm ? flattenChannelEvents(state.song, state.activeChannel) : [];
  const relInfo = formatRelationBadge(state.penRelation);
  const rhythmBadge = isRhythm
    ? ` #${Math.min(allChNotes.length, state.rhythmNoteIndex + 1)}/${allChNotes.length} `
    : "";
  const mmlTag = "[^M:MML]";
  const rightWidth =
    state.activeChannel === 3
      ? mmlTag.length + 2
      : (isRhythm ? rhythmBadge.length + 2 : relInfo.label.length + 4) + mmlTag.length + 5;
  const scoreLimit = Math.max(x + 6, maxRight - rightWidth);

  const tokens = buildScoreTokens(
    notes,
    state.activeChannel,
    pattern.steps,
    state.song.rootNote,
    state.song.scale,
  );

  for (const tok of tokens) {
    if (tok.beatBoundary && x + 2 < scoreLimit) {
      text(frame, x, row0Y, "│", { fg: COLORS.textBeat, bg: COLORS.bgPanel });
      x += 2;
    }
    const label = tok.text;
    if (x + label.length + 1 >= scoreLimit) {
      text(frame, x, row0Y, "…", { fg: COLORS.textMuted, bg: COLORS.bgPanel });
      break;
    }

    const coversPen = state.cursorStep >= tok.step && state.cursorStep < tok.step + tok.length;
    const coversPlay = isPlayingHere && pb.step >= tok.step && pb.step < tok.step + tok.length;

    const style = coversPlay
      ? { fg: COLORS.bgDeep, bg: COLORS.accentGold, bold: true }
      : coversPen
        ? { fg: COLORS.bgDeep, bg: isRhythm ? COLORS.accentGold : ch.color, bold: true }
        : tok.isRest
          ? { fg: COLORS.textMuted, bg: COLORS.bgPanel }
          : { fg: ch.color, bg: COLORS.bgPanel };

    text(frame, x, row0Y, label, style);
    const tokStep = tok.step;
    state.hitRegions.push({
      rect: { x, y: row0Y, columns: label.length, rows: 1 },
      onClick: () => {
        state.cursorStep = tokStep;
      },
    });
    x += label.length + 1;
  }

  let rx = maxRight - mmlTag.length;
  if (rx > x) {
    text(frame, rx, row0Y, mmlTag, { fg: COLORS.accentPurple, bg: COLORS.bgPanel, bold: true });
    state.hitRegions.push({
      rect: { x: rx, y: row0Y, columns: mmlTag.length, rows: 1 },
      onClick: () => {
        state.openMmlDialog?.();
      },
    });

    if (state.activeChannel !== 3) {
      if (isRhythm) {
        rx -= rhythmBadge.length + 1;
        if (rx > x) {
          text(frame, rx, row0Y, rhythmBadge, {
            fg: COLORS.bgDeep,
            bg: COLORS.accentGold,
            bold: true,
          });
        }
      } else {
        const relW = 10;
        rx -= relW + 1;
        if (rx > x) {
          text(frame, rx, row0Y, relInfo.label, {
            fg: relInfo.fg,
            bg: relInfo.bg,
            bold: state.penRelation !== "auto",
          });
          state.hitRegions.push({
            rect: { x: rx, y: row0Y, columns: relW, rows: 1 },
            onClick: () => {
              const idx = REL_CYCLE.indexOf(state.penRelation);
              state.penRelation = REL_CYCLE[(idx + 1) % REL_CYCLE.length];
              setStatus(
                state,
                `다음 음 관계 → ${formatRelationBadge(state.penRelation).label.trim()}`,
                "info",
              );
            },
          });
        }
        const octStr = `O${state.penOctave} `;
        rx -= octStr.length + 1;
        if (rx > x) {
          text(frame, rx, row0Y, octStr, { fg: COLORS.accentGold, bg: COLORS.bgPanel, bold: true });
        }
      }
    }
  }

  // Row 1: Left-hand q a s d f Duration Palette + Mode-specific guidance
  const row1Y = rect.y + 1;
  paint(frame, { x: rect.x, y: row1Y, columns: rect.columns, rows: 1 }, { bg: COLORS.bgDeep });
  let px = rect.x + 1;

  if (state.activeChannel === 3) {
    const drumGuide =
      state.inputMode === "pen"
        ? "DRUM PEN: [1-7] or [K S C T H O L X] · Shift+Key:겹치기 · [0]쉼표 · [Bksp]지우기"
        : "GRID MODE: ↑↓←→ + Enter/Click · [W] Kit · [^R] Groove · [V] Drum Pen";
    text(
      frame,
      px,
      row1Y,
      drumGuide,
      { fg: state.inputMode === "pen" ? COLORS.accentGreen : COLORS.textDim, bg: COLORS.bgDeep },
      { x: rect.x, y: row1Y, columns: rect.columns, rows: 1 },
    );
    return;
  }

  for (const opt of DURATION_OPTIONS) {
    const isBase = state.defaultNoteLen === opt.steps;
    const isDotted = opt.dottedSteps !== opt.steps && state.defaultNoteLen === opt.dottedSteps;
    const sym = isDotted ? `${opt.symbol}.` : opt.symbol;
    const pill = `${opt.key}:${sym}${opt.beatsLabel}`;
    if (px + pill.length + 1 >= maxRight) break;

    const style = isDotted
      ? { fg: COLORS.bgDeep, bg: COLORS.accentGold, bold: true }
      : isBase
        ? { fg: COLORS.bgDeep, bg: isRhythm ? COLORS.accentGold : COLORS.accentCyan, bold: true }
        : { fg: COLORS.textDim, bg: COLORS.bgPanel };

    text(frame, px, row1Y, pill, style);
    const baseSteps = opt.steps;
    const dotSteps = opt.dottedSteps;
    state.hitRegions.push({
      rect: { x: px, y: row1Y, columns: pill.length, rows: 1 },
      onClick: (_mx, _my, button) => {
        state.defaultNoteLen = button === "right" ? dotSteps : baseSteps;
        setStatus(
          state,
          `박자 → ${durationSymbol(state.defaultNoteLen)} (${state.defaultNoteLen} steps)`,
          "info",
        );
      },
    });
    px += pill.length + 1;
  }

  const dotPill = "⇧/⌥:점";
  if (px + 8 < maxRight) {
    const isDotted =
      state.defaultNoteLen === 3 ||
      state.defaultNoteLen === 6 ||
      state.defaultNoteLen === 12 ||
      state.defaultNoteLen === 24;
    text(frame, px, row1Y, dotPill, {
      fg: isDotted ? COLORS.bgDeep : COLORS.accentGold,
      bg: isDotted ? COLORS.accentGold : COLORS.bgPanel,
      bold: isDotted,
    });
    state.hitRegions.push({
      rect: { x: px, y: row1Y, columns: 7, rows: 1 },
      onClick: () => {
        state.defaultNoteLen = toggleDottedDuration(state.defaultNoteLen);
        setStatus(
          state,
          `점음표 토글 → ${durationSymbol(state.defaultNoteLen)} (${state.defaultNoteLen} steps)`,
          "info",
        );
      },
    });
    px += 8;
  }

  const penHint =
    state.inputMode === "rhythm"
      ? "←→:이동 · 0:쉼 삽입 · Home:첫음 · Bksp:이전 · [B]음정모드"
      : state.inputMode === "pen"
        ? "1-7음/0쉼(⇧♯⌥♭) · ↑↓=관계 · [B]박자모드 · T:이음"
        : "GRID: 화살표+Enter · [V] 음정모드 · [B] 박자모드";
  if (px + 10 < maxRight) {
    text(
      frame,
      px,
      row1Y,
      penHint,
      {
        fg:
          state.inputMode === "rhythm"
            ? COLORS.accentGold
            : state.inputMode === "pen"
              ? COLORS.textDim
              : COLORS.accentPurple,
        bg: COLORS.bgDeep,
      },
      { x: rect.x, y: row1Y, columns: rect.columns, rows: 1 },
    );
  }
}
