import { type Frame, paint, type Rect, text, widthOf } from "tui";
import {
  buildScoreTokens,
  DURATION_OPTIONS,
  durationSymbol,
  type PitchRelation,
  toggleDottedDuration,
} from "../model/notation.ts";
import { findPrecedingGlobalPitch, flattenChannelEvents } from "../model/rhythmPass.ts";
import { tripletsIn } from "../model/triplets.ts";
import { currentTriplet, selectTripletSlot } from "./tripletEditing.ts";
import type { ChannelId } from "../model/types.ts";
import { drawPointerButton } from "./controls.ts";
import { toggleRepitch } from "./pitchEntry.ts";
import { announcePitchRelation, currentScoreNote, getActivePattern, pitchRelationLabel, setStatus, type AppState } from "./state.ts";
import { COLORS } from "./theme.ts";

const REL_CYCLE: readonly PitchRelation[] = ["auto", "up", "down", "same"];

const RELATION_STYLE = {
  up: { bg: COLORS.accentGreen, fg: COLORS.bgDeep },
  down: { bg: COLORS.accentPink, fg: COLORS.bgDeep },
  same: { bg: COLORS.accentGold, fg: COLORS.bgDeep },
  auto: { bg: COLORS.bgSelected, fg: COLORS.textDim },
} satisfies Record<PitchRelation, { bg: string; fg: string }>;

export function scoreRibbonRows(channel: ChannelId): number {
  return channel === 3 ? 2 : 3;
}

/** Draw the duration and pitch rows above the input controls. Drums use one score row. */
export function drawScoreRibbon(frame: Frame, rect: Rect, state: AppState): void {
  const ribbonRows = scoreRibbonRows(state.activeChannel);
  if (rect.rows < ribbonRows || rect.columns < 24) return;

  const { ribbon, status } = state.messages;
  const width = (label: string): number => widthOf(label, frame.cells.ambiguousWidth);
  const pattern = getActivePattern(state);
  const ch = state.song.channels[state.activeChannel];
  const notes = pattern.notes[state.activeChannel];
  const pb = state.synth.getPlaybackState();
  const isPlayingHere = pb.playing && pb.patternIndex === state.activePattern;

  const scoreRows = ribbonRows - 1;
  const row0Y = rect.y;
  const pitchY = row0Y + scoreRows - 1;
  paint(frame, { x: rect.x, y: row0Y, columns: rect.columns, rows: scoreRows }, { bg: COLORS.bgPanel });

  let x = rect.x + 1;
  const maxRight = rect.x + rect.columns - 1;

  const modeBadge = ` ${ribbon.modes[state.inputMode]} `;
  const isRepitch = state.inputMode === "repitch";
  const modeBg = isRepitch ? COLORS.accentPink :
    state.inputMode === "rhythm"
      ? COLORS.accentGold
      : state.inputMode === "pen"
        ? COLORS.accentCyan
        : COLORS.accentPurple;

  x += drawPointerButton(frame, x, row0Y, {
    id: "score-mode", label: modeBadge,
    style: { fg: COLORS.bgDeep, bg: modeBg, bold: true },
    onPress: () => {
      if (state.activeChannel !== 3) {
        state.toggleRhythmMode?.();
      } else {
        state.inputMode = state.inputMode === "pen" ? "grid" : "pen";
      }
    },
  }) + 1;

  const dividerWidth = width("│") + 1;
  const drawDivider = (fg: typeof COLORS.border | typeof COLORS.textBeat): void => {
    for (let y = row0Y; y <= pitchY; y++) text(frame, x, y, "│", { fg, bg: COLORS.bgPanel });
  };
  drawDivider(COLORS.border);
  x += dividerWidth;

  const isRhythm = state.inputMode === "rhythm" && state.activeChannel !== 3;
  const allChNotes = isRhythm ? flattenChannelEvents(state.song, state.activeChannel) : [];
  const label = pitchRelationLabel(state);
  const relationBadge = ` ${label} `;
  const relationWidth = width(relationBadge);
  const positionBadge = state.repitch
    ? ` #${Math.min(state.repitch.index + 1, notes.length)}/${notes.length} `
    : `O${state.penOctave} `;
  const rhythmBadge = isRhythm
    ? ` #${Math.min(allChNotes.length, state.rhythmNoteIndex + 1)}/${allChNotes.length} `
    : "";
  const mmlTag = "[^M:MML]";
  const rightWidth = mmlTag.length + 2 + (state.activeChannel === 3
    ? 0
    : isRhythm ? rhythmBadge.length + 1 : relationWidth + width(positionBadge) + 2);
  const scoreLimit = Math.min(maxRight, Math.max(x + 6, maxRight - rightWidth));

  const tokens = buildScoreTokens(
    notes,
    state.activeChannel,
    pattern.steps,
    state.song.rootNote,
    state.song.scale,
    tripletsIn(pattern, state.activeChannel),
    state.pitchModes[state.activeChannel],
    state.activeChannel === 3 ? null : findPrecedingGlobalPitch(state.song, state.activeChannel, state.activePattern, 0),
    state.penOctave,
  );
  const selectedTriplet = currentTriplet(state);

  for (const tok of tokens) {
    if (tok.beatBoundary && x + dividerWidth < scoreLimit) {
      drawDivider(COLORS.textBeat);
      x += dividerWidth;
    }
    const durationWidth = width(tok.durationLabel);
    const pitchWidth = width(tok.pitchLabel);
    const tokenWidth = Math.max(durationWidth, pitchWidth);
    if (x + tokenWidth >= scoreLimit) {
      text(frame, x, pitchY, "…", { fg: COLORS.textMuted, bg: COLORS.bgPanel });
      break;
    }

    const coversPen = tok.triplet && selectedTriplet
      ? selectedTriplet.group === tok.triplet.group && selectedTriplet.index === tok.triplet.index
      : state.cursorStep >= tok.step && state.cursorStep < tok.step + tok.length;
    const coversPlay = isPlayingHere && pb.step >= tok.step && pb.step < tok.step + tok.length;

    const style = coversPlay
      ? { fg: COLORS.bgDeep, bg: COLORS.accentGold, bold: true }
      : coversPen
        ? { fg: COLORS.bgDeep, bg: isRhythm || isRepitch ? modeBg : ch.color, bold: true }
        : tok.isRest
          ? { fg: COLORS.textMuted, bg: COLORS.bgPanel }
          : { fg: ch.color, bg: COLORS.bgPanel };

    const tokenRect = { x, y: row0Y, columns: tokenWidth, rows: scoreRows };
    paint(frame, tokenRect, style);
    if (scoreRows > 1) {
      text(frame, x + Math.floor((tokenWidth - durationWidth) / 2), row0Y, tok.durationLabel, style, tokenRect);
    }
    const pitchStyle = scoreRows > 1 && !tok.isRest ? { ...style, bold: true } : style;
    text(frame, x + Math.floor((tokenWidth - pitchWidth) / 2), pitchY, tok.pitchLabel, pitchStyle, tokenRect);
    state.hitRegions.push({
      rect: tokenRect,
      onClick: (_x, _y, button) => {
        if (button !== "left") return;
        if (tok.triplet) selectTripletSlot(state, tok.triplet.group, tok.triplet.index);
        else state.selectScoreToken?.(tok.step, tok.isRest);
      },
    });
    x += tokenWidth + 1;
  }

  let rx = maxRight - mmlTag.length;
  if (rx > x) {
    drawPointerButton(frame, rx, row0Y, {
      id: "score-mml", label: mmlTag,
      style: { fg: COLORS.accentPurple, bg: COLORS.bgPanel, bold: true },
      onPress: () => state.openMmlDialog?.(),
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
          drawPointerButton(frame, rx, row0Y, {
            id: "score-relation", label: relationBadge,
            style: { ...RELATION_STYLE[state.penRelation], bold: state.penRelation !== "auto" },
            onPress: () => {
              const idx = REL_CYCLE.indexOf(state.penRelation);
              state.penRelation = REL_CYCLE[(idx + 1) % REL_CYCLE.length];
              announcePitchRelation(state);
            },
          });
        }
        rx -= width(positionBadge) + 1;
        if (rx > x) {
          text(frame, rx, row0Y, positionBadge, { fg: isRepitch ? modeBg : COLORS.accentGold, bg: COLORS.bgPanel, bold: true });
        }
      }
    }
  }

  // Left-hand q a s d f duration palette and mode-specific guidance.
  const paletteY = pitchY + 1;
  paint(frame, { x: rect.x, y: paletteY, columns: rect.columns, rows: 1 }, { bg: COLORS.bgDeep });
  let px = rect.x + 1;

  if (state.activeChannel === 3) {
    const drumGuide = state.inputMode === "pen" ? ribbon.drumPen : ribbon.drumGrid;
    text(
      frame,
      px,
      paletteY,
      drumGuide,
      { fg: state.inputMode === "pen" ? COLORS.accentGreen : COLORS.textDim, bg: COLORS.bgDeep },
      { x: rect.x, y: paletteY, columns: rect.columns, rows: 1 },
    );
    return;
  }

  const repitchLabel = `[${ribbon.repitchButton}]`;
  const repitchWidth = width(repitchLabel);
  const repitchX = maxRight - repitchWidth;
  const paletteRight = repitchX - 1;
  const paletteRect = { x: rect.x, y: paletteY, columns: paletteRight - rect.x, rows: 1 };
  drawPointerButton(frame, repitchX, paletteY, {
    id: "score-repitch", label: repitchLabel,
    style: { fg: isRepitch ? COLORS.bgDeep : COLORS.accentPink, bg: isRepitch ? COLORS.accentPink : COLORS.bgPanel, bold: true },
    onPress: () => toggleRepitch(state),
  });

  if (isRepitch) {
    text(frame, px, paletteY, ribbon.hints.repitch, { fg: modeBg, bg: COLORS.bgDeep }, paletteRect);
    return;
  }

  const selected = currentScoreNote(state);
  const length = selected?.note.length ?? state.defaultNoteLen;
  for (const opt of DURATION_OPTIONS) {
    const isBase = length === opt.steps;
    const isDotted = opt.dottedSteps !== opt.steps && length === opt.dottedSteps;
    const sym = isDotted ? `${opt.symbol}.` : opt.symbol;
    const pill = `${opt.key}:${sym}${opt.beatsLabel}`;
    const pillWidth = width(pill);
    if (px + pillWidth > paletteRight) break;

    const style = isDotted
      ? { fg: COLORS.bgDeep, bg: COLORS.accentGold, bold: true }
      : isBase
        ? { fg: COLORS.bgDeep, bg: isRhythm ? COLORS.accentGold : COLORS.accentCyan, bold: true }
        : { fg: COLORS.textDim, bg: COLORS.bgPanel };

    text(frame, px, paletteY, pill, style);
    state.hitRegions.push({
      rect: { x: px, y: paletteY, columns: pillWidth, rows: 1 },
      onClick: (_mx, _my, button) => {
        if (button !== "middle") state.applyDuration?.(opt.key, button === "right");
      },
    });
    px += pillWidth + 1;
  }

  const dotPill = ribbon.dotted;
  const dotWidth = width(dotPill);
  if (px + dotWidth <= paletteRight) {
    const isDotted = [3, 6, 12, 24].includes(length);
    drawPointerButton(frame, px, paletteY, {
      id: "score-dotted", label: dotPill,
      style: { fg: isDotted ? COLORS.bgDeep : COLORS.accentGold, bg: isDotted ? COLORS.accentGold : COLORS.bgPanel, bold: isDotted },
      onPress: () => {
        const nextLength = toggleDottedDuration(currentScoreNote(state)?.note.length ?? state.defaultNoteLen);
        if (state.resizeSelectedNote?.(nextLength)) return;
        state.defaultNoteLen = nextLength;
        setStatus(
          state,
          status.dotted(durationSymbol(state.defaultNoteLen), state.defaultNoteLen),
          "info",
        );
      },
    });
    px += dotWidth + 1;
  }

  const penHint = selected ? ribbon.selectedNote : ribbon.hints[state.inputMode];
  if (px + 10 < paletteRight) {
    text(
      frame,
      px,
      paletteY,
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
      paletteRect,
    );
  }
}
