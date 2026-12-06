import { type Frame, paint, type Rect, text, widthOf } from "tui";
import {
  buildScoreTokens,
  DURATION_OPTIONS,
  durationSymbol,
  type PitchRelation,
  toggleDottedDuration,
} from "../model/notation.ts";
import { flattenChannelEvents } from "../model/rhythmPass.ts";
import { announcePitchRelation, getActivePattern, setStatus, type AppState } from "./state.ts";
import { COLORS } from "./theme.ts";

const REL_CYCLE: readonly PitchRelation[] = ["auto", "up", "down", "same"];

const RELATION_STYLE = {
  up: { bg: COLORS.accentGreen, fg: COLORS.bgDeep },
  down: { bg: COLORS.accentPink, fg: COLORS.bgDeep },
  same: { bg: COLORS.accentGold, fg: COLORS.bgDeep },
  auto: { bg: COLORS.bgSelected, fg: COLORS.textDim },
} satisfies Record<PitchRelation, { bg: string; fg: string }>;

/**
 * Draws the 2-row Handwritten Relative-Score Ribbon & Left-Hand Duration Palette
 * supporting both Pitch (pen) and Rhythm modes.
 */
export function drawScoreRibbon(frame: Frame, rect: Rect, state: AppState): void {
  if (rect.rows < 2 || rect.columns < 24) return;

  const { ribbon, status } = state.messages;
  const width = (label: string): number => widthOf(label, frame.cells.ambiguousWidth);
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

  const modeBadge = ` ${ribbon.modes[state.inputMode]} `;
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
  const modeBadgeWidth = width(modeBadge);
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
  const relationBadge = ` ${ribbon.relation[state.penRelation]} `;
  const relationWidth = width(relationBadge);
  const octStr = `O${state.penOctave} `;
  const rhythmBadge = isRhythm
    ? ` #${Math.min(allChNotes.length, state.rhythmNoteIndex + 1)}/${allChNotes.length} `
    : "";
  const mmlTag = "[^M:MML]";
  const rightWidth = mmlTag.length + 2 + (state.activeChannel === 3
    ? 0
    : isRhythm ? rhythmBadge.length + 1 : relationWidth + octStr.length + 2);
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
    const labelWidth = width(label);
    if (x + labelWidth + 1 >= scoreLimit) {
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
      rect: { x, y: row0Y, columns: labelWidth, rows: 1 },
      onClick: () => {
        state.cursorStep = tokStep;
      },
    });
    x += labelWidth + 1;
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
        rx -= relationWidth + 1;
        if (rx > x) {
          text(frame, rx, row0Y, relationBadge, {
            ...RELATION_STYLE[state.penRelation],
            bold: state.penRelation !== "auto",
          });
          state.hitRegions.push({
            rect: { x: rx, y: row0Y, columns: relationWidth, rows: 1 },
            onClick: () => {
              const idx = REL_CYCLE.indexOf(state.penRelation);
              state.penRelation = REL_CYCLE[(idx + 1) % REL_CYCLE.length];
              announcePitchRelation(state);
            },
          });
        }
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
    const drumGuide = state.inputMode === "pen" ? ribbon.drumPen : ribbon.drumGrid;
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
    const pillWidth = width(pill);
    if (px + pillWidth + 1 >= maxRight) break;

    const style = isDotted
      ? { fg: COLORS.bgDeep, bg: COLORS.accentGold, bold: true }
      : isBase
        ? { fg: COLORS.bgDeep, bg: isRhythm ? COLORS.accentGold : COLORS.accentCyan, bold: true }
        : { fg: COLORS.textDim, bg: COLORS.bgPanel };

    text(frame, px, row1Y, pill, style);
    const baseSteps = opt.steps;
    const dotSteps = opt.dottedSteps;
    state.hitRegions.push({
      rect: { x: px, y: row1Y, columns: pillWidth, rows: 1 },
      onClick: (_mx, _my, button) => {
        state.defaultNoteLen = button === "right" ? dotSteps : baseSteps;
        setStatus(
          state,
          status.duration(status.steps(durationSymbol(state.defaultNoteLen), state.defaultNoteLen)),
          "info",
        );
      },
    });
    px += pillWidth + 1;
  }

  const dotPill = ribbon.dotted;
  const dotWidth = width(dotPill);
  if (px + dotWidth + 1 < maxRight) {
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
      rect: { x: px, y: row1Y, columns: dotWidth, rows: 1 },
      onClick: () => {
        state.defaultNoteLen = toggleDottedDuration(state.defaultNoteLen);
        setStatus(
          state,
          status.dotted(durationSymbol(state.defaultNoteLen), state.defaultNoteLen),
          "info",
        );
      },
    });
    px += dotWidth + 1;
  }

  const penHint = ribbon.hints[state.inputMode];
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
