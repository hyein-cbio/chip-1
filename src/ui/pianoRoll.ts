import { drawBox, type Frame, type Key, paint, type Rect, text } from "tui";
import { foldMidiToChipRange } from "../audio/chips.ts";
import { PITCH_ARROWS, relativeMidi } from "../model/notation.ts";
import { canMoveNote, findNoteAt, toggleNoteInPattern } from "../model/project.ts";
import { findGlobalEventIndex, findPrecedingGlobalPitch } from "../model/rhythmPass.ts";
import { overlapsTriplets, tripletPitchReference, tripletsIn } from "../model/triplets.ts";
import { currentTriplet, selectTripletSlot } from "./tripletEditing.ts";
import { isPitchInScale, isRootPitch, midiToName, mod } from "../model/theory.ts";
import { CHIP_ENGINE_MAP, DRUM_LANES, type ChannelId } from "../model/types.ts";
import { drawScoreRibbon, scoreRibbonRows } from "./scoreRibbon.ts";
import {
  currentScoreNote,
  getActivePattern,
  getChannelRows,
  scrollPianoRoll,
  setStatus,
  syncCursorRowToPitch,
  type AppState,
} from "./state.ts";
import { COLORS, type HitRegion } from "./theme.ts";

export function handlePianoNoteDrag(
  state: AppState, mouse: NonNullable<Key["mouse"]>, target: HitRegion | undefined,
): boolean {
  const cell = target?.pianoCell;
  const pattern = getActivePattern(state);
  const channel = state.activeChannel;
  if (mouse.action === "press") {
    state.noteDrag = null;
    if (mouse.button !== "left" || !cell) return false;
    const note = findNoteAt(pattern.notes[channel], cell.step, cell.pitch);
    if (!note) return false;
    // Distinguish an ordinary click from a drag before acting on an occupied cell.
    state.noteDrag = { pattern, channel, note, source: cell, moved: false, preview: null };
    return true;
  }

  const drag = state.noteDrag;
  if (!drag) return false;
  if (mouse.action === "move" || mouse.action.startsWith("scroll-")) {
    state.noteDrag = null;
    return mouse.action === "move";
  }
  const release = mouse.action === "release" && (mouse.button === "left" || mouse.button === "none");
  if (!release && !(mouse.action === "drag" && mouse.button === "left")) return false;
  if (release || drag.pattern !== pattern || drag.channel !== channel) state.noteDrag = null;
  if (drag.pattern !== pattern || drag.channel !== channel || !pattern.notes[channel].includes(drag.note)) return true;

  const sameCell = cell?.step === drag.source.step && cell.pitch === drag.source.pitch;
  if (!sameCell) drag.moved = true;
  if (!cell || sameCell) {
    drag.preview = null;
    if (release && sameCell && !drag.moved) target?.onClick(mouse.x, mouse.y, "left");
    return true;
  }

  // Keep the grabbed segment (not necessarily the note head) under the pointer.
  const step = cell.step - (drag.source.step - drag.note.step);
  const pitch = cell.pitch;
  const valid = canMoveNote(pattern, channel, drag.note, step, pitch);
  if (!release) {
    drag.preview = valid ? { ...drag.note, step, pitch } : null;
    return true;
  }
  const status = state.messages.status;
  if (!valid) {
    setStatus(state, status.noteMoveBlocked, "warn");
    return true;
  }

  state.scoreSelection = null;
  state.undo.push(state.song);
  drag.note.step = step;
  drag.note.pitch = pitch;
  pattern.notes[channel].sort((a, b) => a.step - b.step || a.pitch - b.pitch);
  state.cursorStep = step;
  syncCursorRowToPitch(state, pitch);
  state.lastWrittenStep = null;
  state.lastWrittenPitch = null;
  state.penCapacityAt = null;
  if (channel !== 3) state.penRefMidi = pitch;
  if (state.inputMode === "rhythm") {
    state.rhythmNoteIndex = findGlobalEventIndex(state.song, channel, state.activePattern, step);
  }
  state.synth.triggerPreview(channel, pitch, drag.note.length);
  setStatus(state, status.noteMoved(channel === 3 ? DRUM_LANES[pitch].name : midiToName(pitch), step + 1), "ok");
  return true;
}

function isBlackKey(midi: number): boolean {
  const n = mod(midi, 12);
  return n === 1 || n === 3 || n === 6 || n === 8 || n === 10;
}

export function drawPianoRoll(frame: Frame, rect: Rect, state: AppState): void {
  if (rect.columns < 24 || rect.rows < 9) return;

  const ch = state.song.channels[state.activeChannel];
  const pattern = getActivePattern(state);
  const steps = pattern.steps;
  const pb = state.synth.getPlaybackState();
  const isPlayingThisPattern = pb.playing && pb.patternIndex === state.activePattern;

  paint(frame, rect, { bg: COLORS.bgDeep });

  // Register full-panel scroll region FIRST so wheel works anywhere over the Piano Roll
  const handleWheel = (dir: "up" | "down"): void => {
    const step = !state.scaleLock && state.activeChannel !== 3 ? 2 : 1;
    scrollPianoRoll(state, dir === "up" ? -step : step);
  };
  state.hitRegions.push({
    rect,
    onClick: () => {},
    onScroll: handleWheel,
  });

  const allRows = getChannelRows(state);
  const ribbonRows = scoreRibbonRows(state.activeChannel);
  const estGridRows = Math.max(1, rect.rows - ribbonRows - 3); // box border + beat ruler
  state.pianoGridRows = estGridRows;
  if (allRows.length > 0) {
    state.cursorRow = Math.max(0, Math.min(allRows.length - 1, state.cursorRow));
    const estMaxScroll = Math.max(0, allRows.length - estGridRows);
    if (state.needsRegisterCenter) {
      state.needsRegisterCenter = false;
      state.scrollRow = Math.max(
        0,
        Math.min(estMaxScroll, state.cursorRow - Math.floor(estGridRows / 2)),
      );
    } else if (state.cursorRow < state.scrollRow) {
      state.scrollRow = state.cursorRow;
    } else if (state.cursorRow >= state.scrollRow + estGridRows) {
      state.scrollRow = state.cursorRow - estGridRows + 1;
    }
    state.scrollRow = Math.max(0, Math.min(estMaxScroll, state.scrollRow));
  }

  const patchName = state.synth.describeChannelPatch(state.activeChannel);
  const rangeBadge =
    state.activeChannel !== 3 && allRows.length > 0
      ? ` · ${midiToName(allRows[state.scrollRow])}–${midiToName(allRows[Math.min(allRows.length - 1, state.scrollRow + estGridRows - 1)])}`
      : "";
  const modeBadge =
    state.activeChannel === 3
      ? `DRUM KIT (${patchName})`
      : state.scaleLock
        ? `${patchName} · SCALE LOCK${rangeBadge}`
        : `${patchName} · CHROMATIC${rangeBadge}`;
  const boxTitle = ` ${pattern.id}: ${pattern.name} · CH${state.activeChannel + 1} ${ch.name} · ${modeBadge} `;
  const inner = drawBox(frame.cells, rect, {
    border: "rounded",
    style: frame.styles.style({ fg: ch.color, bg: COLORS.bgDeep }),
    title: boxTitle,
    titleStyle: frame.styles.style({ fg: ch.color, bg: COLORS.bgDeep, bold: true }),
  });

  if (inner.rows < ribbonRows + 3 || inner.columns < 20) return;

  drawScoreRibbon(
    frame,
    { x: inner.x, y: inner.y, columns: inner.columns, rows: ribbonRows },
    state,
  );

  // Step ruler and grid start immediately below the score ribbon.
  const gridRows = inner.rows - ribbonRows - 1;
  state.pianoGridRows = gridRows;
  const hasScrollbar = allRows.length > gridRows;
  const gutterW = state.activeChannel === 3 ? 13 : 8;
  const gridX = inner.x + gutterW;
  const availW = Math.max(steps, inner.columns - gutterW - (hasScrollbar ? 2 : 1));
  const cellW = Math.max(2, Math.min(5, Math.floor(availW / steps)));
  const rulerY = inner.y + ribbonRows;

  text(
    frame,
    inner.x + 1,
    rulerY,
    state.activeChannel === 3 ? "#  DRUM    " : "# NOTE ",
    { fg: COLORS.textMuted, bg: COLORS.bgHeader },
  );
  paint(frame, { x: gridX, y: rulerY, columns: cellW * steps, rows: 1 }, { bg: COLORS.bgHeader });

  for (let s = 0; s < steps; s++) {
    const sx = gridX + s * cellW;
    const isBeat = s % 4 === 0;
    const isPlayhead = isPlayingThisPattern && pb.step === s;
    const isCursorCol = state.cursorStep === s;

    let label: string;
    if (isPlayhead) {
      const padL = Math.floor((cellW - 1) / 2);
      label = " ".repeat(padL) + "▼" + " ".repeat(Math.max(0, cellW - padL - 1));
    } else if (isCursorCol && state.inputMode !== "grid") {
      const padL = Math.floor((cellW - 1) / 2);
      const icon = state.inputMode === "rhythm" ? "♫" : state.inputMode === "repitch" ? "↻" : "✎";
      label = " ".repeat(padL) + icon + " ".repeat(Math.max(0, cellW - padL - 1));
    } else if (isBeat) {
      label = `${s / 4 + 1}`.padEnd(cellW, " ");
    } else {
      label = "·".padEnd(cellW, " ");
    }

    const style = isPlayhead
      ? { fg: COLORS.bgDeep, bg: COLORS.accentGold, bold: true }
      : isCursorCol
        ? {
            fg: COLORS.bgDeep,
            bg: state.inputMode === "rhythm" ? COLORS.accentGold
              : state.inputMode === "repitch" ? COLORS.accentPink : COLORS.accentCyan,
            bold: true,
          }
        : isBeat
          ? { fg: COLORS.textMain, bg: COLORS.bgHeader, bold: true }
          : { fg: COLORS.textMuted, bg: COLORS.bgHeader };

    text(frame, sx, rulerY, label.slice(0, cellW), style);
  }

  const gridY = rulerY + 1;

  if (allRows.length === 0) return;
  state.cursorRow = Math.max(0, Math.min(allRows.length - 1, state.cursorRow));
  const maxScroll = Math.max(0, allRows.length - gridRows);
  if (state.cursorRow < state.scrollRow) {
    state.scrollRow = state.cursorRow;
  } else if (state.cursorRow >= state.scrollRow + gridRows) {
    state.scrollRow = state.cursorRow - gridRows + 1;
  }
  state.scrollRow = Math.max(0, Math.min(maxScroll, state.scrollRow));

  const activeNotes = pattern.notes[state.activeChannel];
  const groups = tripletsIn(pattern, state.activeChannel);
  const selectedTriplet = currentTriplet(state);
  const drawTripletSlot = (group: (typeof groups)[number], index: number, y: number, ruler: boolean): void => {
    const span = group.spanSteps * cellW;
    // A two-column terminal cell cannot display three independent targets. Use a group marker there;
    // its selection can still be moved between all slots by keyboard or in the score strip.
    if (span < 3 && (ruler ? index !== 0 : true)) return;
    const x = gridX + group.step * cellW + Math.floor(index * span / 3);
    const columns = span < 3 ? span : Math.floor((index + 1) * span / 3) - Math.floor(index * span / 3);
    const slot = group.slots[index];
    const selected = selectedTriplet?.group === group && selectedTriplet.index === index;
    const glyph = span < 3 ? "³" : ruler ? String(index + 1) : slot.type === "rest" ? "0" : slot.tie ? "&" : String(index + 1);
    const rect = { x, y, columns, rows: 1 };
    text(frame, x, y, glyph.padEnd(columns, ruler ? "─" : "▰"),
      { fg: selected ? COLORS.bgDeep : ch.color, bg: selected ? COLORS.accentGold : COLORS.bgPanel }, rect);
    state.hitRegions.push({ rect, onClick: (_x, _y, button) => {
      if (button === "left") selectTripletSlot(state, group, index);
    }, onScroll: handleWheel });
  };
  for (const group of groups) for (let i = 0; i < 3; i++) drawTripletSlot(group, i, rulerY, true);
  const drag = state.noteDrag;
  const preview = drag?.pattern === pattern && drag.channel === state.activeChannel ? drag.preview : null;
  const ghostChannels: ChannelId[] =
    state.showGhostNotes && state.activeChannel !== 3
      ? ([0, 1, 2] as ChannelId[]).filter((id) => id !== state.activeChannel)
      : [];

  // Show only the pitches the next digit can enter, including any pending direction.
  const degreeHints = new Map<number, string>();
  if (state.inputMode === "pen" && state.activeChannel !== 3) {
    const mode = state.pitchModes[state.activeChannel];
    const previous = selectedTriplet ? tripletPitchReference(selectedTriplet.group, selectedTriplet.index) ?? state.penRefMidi
      : currentScoreNote(state)?.note.pitch
        ?? findPrecedingGlobalPitch(state.song, state.activeChannel, state.activePattern, state.cursorStep);
    const relation = selectedTriplet ? "auto" : state.penRelation;
    const arrow = relation === "up" || relation === "down" ? PITCH_ARROWS[mode][relation] : " ";
    for (let degree = 1; degree <= 7; degree++) {
      const midi = relativeMidi(degree, 0, previous, state.penOctave, relation, state.song.rootNote, state.song.scale, mode);
      if (midi !== null && midi >= 24 && midi <= 96) degreeHints.set(midi, arrow + degree);
    }
  }

  for (let r = 0; r < gridRows; r++) {
    const rowIdx = state.scrollRow + r;
    const y = gridY + r;

    if (rowIdx >= allRows.length) {
      paint(frame, { x: inner.x, y, columns: inner.columns, rows: 1 }, { bg: COLORS.bgDeep });
      continue;
    }

    const pitch = allRows[rowIdx];
    const isCursorRow = rowIdx === state.cursorRow;

    // Left gutter: piano key or drum pen key + label
    let gutterBg: `#${string}` = COLORS.bgPanel;
    let gutterFg: `#${string}` = COLORS.textMain;
    let gutterLabel = "";
    let isRowRoot = false;

    if (state.activeChannel === 3) {
      const lane = DRUM_LANES[pitch] ?? DRUM_LANES[0];
      gutterLabel = ` ${lane.id + 1}:${lane.penKey.toUpperCase()} ${lane.name.slice(0, 5).padEnd(5)} `;
      gutterFg = lane.color;
      gutterBg = isCursorRow ? COLORS.bgCursor : COLORS.bgPanel;
    } else {
      isRowRoot = isRootPitch(pitch, state.song.rootNote);
      const inScale = isPitchInScale(pitch, state.song.rootNote, state.song.scale);
      const black = isBlackKey(pitch);
      const name = midiToName(pitch).padEnd(3, " ");
      const deg = degreeHints.get(pitch);
      gutterLabel = `${deg ?? (isRowRoot ? " ▸" : "  ")} ${name} `;
      gutterBg = isCursorRow
        ? COLORS.bgCursor
        : isRowRoot
          ? COLORS.bgRowRoot
          : black
            ? "#0d1326"
            : COLORS.bgPanel;
      gutterFg = isCursorRow
        ? COLORS.accentCyan
        : deg !== undefined
          ? isRowRoot
            ? COLORS.accentGold
            : COLORS.accentCyan
          : isRowRoot
            ? COLORS.accentGold
            : inScale
              ? COLORS.textMain
              : COLORS.textMuted;
    }

    text(frame, inner.x, y, gutterLabel.slice(0, gutterW), {
      fg: gutterFg,
      bg: gutterBg,
      bold: isCursorRow || isRowRoot,
    });

    state.hitRegions.push({
      rect: { x: inner.x, y, columns: gutterW, rows: 1 },
      onClick: () => {
        state.cursorRow = rowIdx;
        if (state.activeChannel !== 3) state.penRefMidi = pitch;
        state.synth.triggerPreview(state.activeChannel, pitch, state.defaultNoteLen);
        if (state.activeChannel === 3) {
          setStatus(state, state.messages.status.audition(ch.name, DRUM_LANES[pitch]?.name ?? "Drum", ""), "info");
        } else {
          const played = foldMidiToChipRange(state.song.chip, state.activeChannel, pitch);
          const chipName = CHIP_ENGINE_MAP[state.song.chip]?.shortName ?? state.song.chip;
          const status = state.messages.status;
          const adjustment = played !== pitch ? status.foldedPitch(chipName, midiToName(played)) : "";
          setStatus(state, status.audition(ch.name, midiToName(pitch), adjustment), "info");
        }
      },
      onScroll: handleWheel,
    });

    const baseRowBg: `#${string}` =
      state.activeChannel === 3
        ? r % 2 === 0
          ? COLORS.bgDeep
          : COLORS.bgRowAlt
        : isRowRoot
          ? COLORS.bgRowRoot
          : r % 2 === 0
            ? COLORS.bgDeep
            : COLORS.bgRowAlt;

    for (let s = 0; s < steps; s++) {
      const sx = gridX + s * cellW;
      const isBeat = s % 4 === 0;
      const isPlayhead = isPlayingThisPattern && pb.step === s;
      const isPenCol = state.inputMode !== "grid" && state.cursorStep === s;
      const isCursor = isCursorRow && state.cursorStep === s;

      const existing = findNoteAt(activeNotes, s, pitch);
      const note = preview?.pitch === pitch && s >= preview.step && s < preview.step + preview.length
        ? preview
        : preview && existing === drag?.note ? undefined : existing;

      let ghostColor: `#${string}` | null = null;
      if (!note && ghostChannels.length > 0) {
        for (const gId of ghostChannels) {
          if (findNoteAt(pattern.notes[gId], s, pitch)) {
            ghostColor = state.song.channels[gId].dimColor;
            break;
          }
        }
      }

      const cellBg: `#${string}` = isPlayhead
        ? COLORS.bgPlayhead
        : isPenCol
          ? "#16243d"
          : baseRowBg;

      if (note) {
        const isStart = note.step === s;
        const isEnd = s === note.step + note.length - 1;
        const noteColor =
          state.activeChannel === 3 ? (DRUM_LANES[pitch]?.color ?? ch.color) : ch.color;

        let glyph: string;
        if (state.activeChannel === 3) {
          glyph =
            cellW >= 5 ? " ◆◆◆ " : cellW === 4 ? " ◆◆ " : cellW === 3 ? " ◆ " : "◆◆";
        } else if (isStart && isEnd) {
          glyph = "█".repeat(Math.max(1, cellW - 1)) + "╸";
        } else if (isStart) {
          glyph = "█".repeat(cellW);
        } else if (isEnd) {
          glyph = "▓".repeat(Math.max(1, cellW - 1)) + "╸";
        } else {
          glyph = "▓".repeat(cellW);
        }

        const isRhythmSelectedNote =
          state.inputMode === "rhythm" &&
          state.cursorStep >= note.step &&
          state.cursorStep < note.step + note.length;

        const style = note === preview || note === state.scoreSelection?.note
          ? { fg: COLORS.bgDeep, bg: COLORS.accentCyan, bold: true }
          : isRhythmSelectedNote
            ? { fg: COLORS.bgDeep, bg: COLORS.accentGold, bold: true }
            : isCursor
              ? { fg: COLORS.bgDeep, bg: COLORS.textMain, bold: true }
              : isPlayhead
                ? { fg: COLORS.textMain, bg: noteColor, bold: true }
                : { fg: noteColor, bg: cellBg, bold: isStart };

        text(frame, sx, y, glyph.slice(0, cellW), style);
      } else if (ghostColor) {
        const glyph = cellW >= 3 ? "┄".repeat(cellW - 1) + " " : "┄".repeat(cellW);
        const style = isCursor
          ? { fg: COLORS.textMain, bg: COLORS.bgCursor, bold: true }
          : { fg: ghostColor, bg: cellBg };
        text(frame, sx, y, glyph, style);
      } else {
        let emptyGlyph: string;
        if (isCursor) {
          emptyGlyph = cellW >= 3 ? "[·]".padEnd(cellW, " ") : "[]";
        } else if (isBeat) {
          emptyGlyph = "│" + " ".repeat(cellW - 1);
        } else {
          emptyGlyph = "·" + " ".repeat(cellW - 1);
        }
        const style = isCursor
          ? { fg: COLORS.accentCyan, bg: COLORS.bgCursor, bold: true }
          : isPlayhead
            ? { fg: COLORS.accentGold, bg: cellBg }
            : { fg: (isBeat ? COLORS.textBeat : "#26324d") as `#${string}`, bg: cellBg };

        text(frame, sx, y, emptyGlyph.slice(0, cellW), style);
      }

      const stepIdx = s;
      state.hitRegions.push({
        rect: { x: sx, y, columns: cellW, rows: 1 },
        pianoCell: { step: stepIdx, pitch },
        onClick: (_mx, _my, button) => {
          const channel = state.activeChannel;
          const existing = findNoteAt(pattern.notes[channel], stepIdx, pitch);
          if (button === "left" && channel !== 3 && existing) {
            state.selectScoreToken?.(existing.step, false, existing.pitch);
            return;
          }
          state.scoreSelection = null;
          state.tripletSelection = null;
          if (overlapsTriplets(pattern, state.activeChannel, stepIdx, 1)) {
            setStatus(state, state.messages.status.tripletProtected, "warn");
            return;
          }
          state.cursorStep = stepIdx;
          state.cursorRow = rowIdx;
          if (state.activeChannel !== 3) state.penRefMidi = pitch;
          if (button === "right") {
            if (existing) {
              state.undo.push(state.song);
              toggleNoteInPattern(
                pattern,
                state.activeChannel,
                stepIdx,
                pitch,
                state.defaultNoteLen,
              );
              syncCursorRowToPitch(state, pitch);
              setStatus(state, state.messages.status.noteErased, "info");
            }
            return;
          }
          state.undo.push(state.song);
          const res = toggleNoteInPattern(
            pattern,
            state.activeChannel,
            stepIdx,
            pitch,
            state.defaultNoteLen,
          );
          syncCursorRowToPitch(state, pitch);
          if (res.added) {
            state.lastWrittenStep = stepIdx;
            state.lastWrittenPitch = pitch;
            state.synth.triggerPreview(state.activeChannel, pitch, state.defaultNoteLen);
            if (state.activeChannel === 3) {
              setStatus(
                state,
                state.messages.status.placed(DRUM_LANES[pitch]?.name ?? "Drum", stepIdx + 1, ""),
                "ok",
              );
            } else {
              const played = foldMidiToChipRange(state.song.chip, state.activeChannel, pitch);
              const chipName = CHIP_ENGINE_MAP[state.song.chip]?.shortName ?? state.song.chip;
              const status = state.messages.status;
              const adjustment = played !== pitch ? status.foldedPitch(chipName, midiToName(played)) : "";
              setStatus(state, status.placed(midiToName(pitch), stepIdx + 1, adjustment), "ok");
            }
          } else {
            setStatus(state, state.messages.status.noteRemoved(stepIdx + 1), "info");
          }
        },
        onScroll: handleWheel,
      });
    }
    for (const group of groups) group.slots.forEach((slot, index) => {
      if (slot.type === "note" && slot.pitch === pitch) drawTripletSlot(group, index, y, false);
    });
  }

  // Drum channel helpful studio guide strip below the 8 drum rows
  if (state.activeChannel === 3 && gridRows > allRows.length + 2) {
    const tipY = gridY + allRows.length + 1;
    const rule = "─".repeat(Math.max(1, inner.columns - 2));
    text(frame, inner.x + 1, tipY, rule, { fg: COLORS.border, bg: COLORS.bgDeep });
    text(
      frame,
      inner.x + 2,
      tipY + 1,
      "DRUM PEN: Type 1-7 or K S C T H O L X · Shift+Letter stacks · [0] Rest · [Bksp] Erase",
      { fg: COLORS.accentGreen, bg: COLORS.bgDeep },
      { x: inner.x, y: tipY + 1, columns: inner.columns, rows: 1 },
    );
    if (tipY + 2 < gridY + gridRows) {
      text(
        frame,
        inner.x + 2,
        tipY + 2,
        "Commands: [0] Rest · [Bksp] Erase · [Ctrl+R] Generate Groove · [Ctrl+M] Drum MML · [Ctrl+I] Chip",
        { fg: COLORS.textMuted, bg: COLORS.bgDeep },
        { x: inner.x, y: tipY + 2, columns: inner.columns, rows: 1 },
      );
    }
  }

  // Right-edge pitch scrollbar with clickable ▲/▼ arrows & proportional thumb
  if (hasScrollbar) {
    const sbX = inner.x + inner.columns - 1;
    const canUp = state.scrollRow > 0;
    const canDown = state.scrollRow < maxScroll;

    text(frame, sbX, gridY, "▲", {
      fg: canUp ? COLORS.accentCyan : COLORS.textBeat,
      bg: COLORS.bgDeep,
      bold: canUp,
    });
    state.hitRegions.push({
      rect: { x: sbX, y: gridY, columns: 1, rows: 1 },
      onClick: () => {
        scrollPianoRoll(state, -3);
      },
      onScroll: handleWheel,
    });

    if (gridRows >= 2) {
      const botY = gridY + gridRows - 1;
      text(frame, sbX, botY, "▼", {
        fg: canDown ? COLORS.accentCyan : COLORS.textBeat,
        bg: COLORS.bgDeep,
        bold: canDown,
      });
      state.hitRegions.push({
        rect: { x: sbX, y: botY, columns: 1, rows: 1 },
        onClick: () => {
          scrollPianoRoll(state, 3);
        },
        onScroll: handleWheel,
      });
    }

    const trackLen = gridRows - 2;
    if (trackLen > 0) {
      const thumbLen = Math.max(1, Math.round((gridRows / allRows.length) * trackLen));
      const thumbStart =
        maxScroll > 0
          ? Math.round((state.scrollRow / maxScroll) * Math.max(0, trackLen - thumbLen))
          : 0;
      for (let i = 0; i < trackLen; i++) {
        const isThumb = i >= thumbStart && i < thumbStart + thumbLen;
        text(frame, sbX, gridY + 1 + i, isThumb ? "┃" : "│", {
          fg: isThumb ? COLORS.accentCyan : COLORS.border,
          bg: COLORS.bgDeep,
        });
      }
    }
  }
}
