import { drawBox, type Frame, paint, type Rect, text } from "tui";
import { deletePatternFromSong } from "../model/project.ts";
import { findGlobalEventIndex } from "../model/rhythmPass.ts";
import { patternHasEvents } from "../model/triplets.ts";
import { createEmptyPattern, MAX_ORDER_LENGTH, MAX_PATTERNS, STEPS_PER_PATTERN } from "../model/types.ts";
import { selectPattern, togglePlayMode } from "./actions.ts";
import { drawPointerButton } from "./controls.ts";
import { setStatus, type AppState } from "./state.ts";
import { COLORS } from "./theme.ts";

import { canEditTripletSong } from "./tripletEditing.ts";

export function addPattern(state: AppState): void {
  const index = state.song.patterns.length;
  if (index >= MAX_PATTERNS) {
    setStatus(state, state.messages.status.patternLimit(MAX_PATTERNS), "warn");
    return;
  }
  state.undo.push(state.song);
  const pattern = createEmptyPattern(index);
  state.song.patterns.push(pattern);
  selectPattern(state, index);
  setStatus(state, state.messages.status.createdPattern(pattern.id), "ok");
}

function requestPatternEdit(state: AppState, index: number, mode: "choose" | "reset"): void {
  const pattern = state.song.patterns[index];
  if (!pattern) return;
  if (mode === "reset" && !patternHasEvents(pattern)) {
    setStatus(state, state.messages.status.patternAlreadyEmpty(`P${index + 1}`), "info");
    return;
  }
  state.pendingPatternEdit = { index, mode };
  state.dialog = "patternEdit";
}

export function resetPattern(state: AppState, index: number): void {
  const pattern = state.song.patterns[index];
  if (!pattern || !patternHasEvents(pattern)) return;
  state.undo.push(state.song);
  // Keep the slot, its name, and every reference to it in ORDER.
  pattern.notes = [[], [], [], []];
  delete pattern.triplets;
  state.synth.setSong(state.song);
  state.rhythmRestAnchor = null;
  if (state.penCapacityAt?.pattern === index) state.penCapacityAt = null;
  if (index === state.activePattern) {
    state.cursorStep = 0;
    state.lastWrittenStep = null;
    state.lastWrittenPitch = null;
    state.penRelation = "auto";
    if (state.inputMode === "rhythm") state.inputMode = "pen";
  } else if (state.inputMode === "rhythm") {
    state.rhythmNoteIndex = Math.max(0, findGlobalEventIndex(
      state.song, state.activeChannel, state.activePattern, state.cursorStep,
    ));
  }
  setStatus(state, state.messages.status.patternReset(`P${index + 1}`), "ok");
}

export function deletePattern(state: AppState, index: number): void {
  if (state.song.patterns.length <= 1 || !state.song.patterns[index]) return;
  const playback = state.synth.getPlaybackState();
  const orderIndex = state.song.order.slice(0, playback.orderIndex).filter((pattern) => pattern !== index).length;
  const deletingSelection = state.activePattern === index;
  if (!canEditTripletSong(state, draft => { deletePatternFromSong(draft, index); })) return;
  state.undo.push(state.song);
  if (playback.patternIndex === index) state.synth.stop(true);
  deletePatternFromSong(state.song, index);

  state.synth.setOrderIndex(orderIndex);
  state.orderPageAnchor = null;
  state.patternPageAnchor = null;
  state.noteDrag = null;
  state.scoreSelection = null;
  const restAnchor = state.rhythmRestAnchor;
  state.rhythmRestAnchor = null;
  const guard = state.penCapacityAt;
  if (guard?.pattern === index) state.penCapacityAt = null;
  else if (guard && guard.pattern > index) guard.pattern--;

  if (deletingSelection) {
    selectPattern(state, Math.min(index, state.song.patterns.length - 1));
    state.lastWrittenPitch = null;
    state.rhythmNoteIndex = 0;
    if (state.inputMode === "rhythm") state.inputMode = "pen";
  } else {
    state.activePattern -= Number(state.activePattern > index);
    state.synth.setActivePattern(state.activePattern);
    if (state.inputMode === "rhythm") {
      const eventIndex = findGlobalEventIndex(state.song, state.activeChannel, state.activePattern, state.cursorStep);
      if (eventIndex < 0) {
        state.rhythmNoteIndex = 0;
        state.inputMode = "pen";
      } else {
        state.rhythmNoteIndex = eventIndex;
        if (restAnchor) {
          state.rhythmRestAnchor = { index: eventIndex, step: state.activePattern * STEPS_PER_PATTERN + state.cursorStep };
        }
      }
    }
  }
  setStatus(state, state.messages.status.patternDeleted(`P${index + 1}`), "ok");
}

export function duplicatePreviousPattern(state: AppState): void {
  const index = state.activePattern;
  const src = state.song.patterns[index - 1];
  const dst = state.song.patterns[index];
  const status = state.messages.status;
  if (!src || !dst) {
    setStatus(state, status.noPreviousPattern, "info");
    return;
  }
  const from = `P${index}`;
  const to = `P${index + 1}`;
  if (!patternHasEvents(src)) {
    setStatus(state, status.patternAlreadyEmpty(from), "info");
    return;
  }
  if (patternHasEvents(dst)) {
    setStatus(state, status.duplicatePatternNeedsBlank(to), "warn");
    return;
  }
  const remainingSteps = (MAX_PATTERNS - index) * STEPS_PER_PATTERN;
  if (src.notes.some((notes) => notes.some((note) => note.step + note.length > remainingSteps))) {
    setStatus(state, status.duplicatePatternOverflow(to), "warn");
    return;
  }

  if (!canEditTripletSong(state, draft => {
    draft.patterns[index].notes = structuredClone(src.notes);
    if (src.triplets) draft.patterns[index].triplets = structuredClone(src.triplets);
    if (!draft.order.includes(index) && draft.order.length < MAX_ORDER_LENGTH) draft.order.push(index);
  })) return;
  state.undo.push(state.song);
  // Keep the destination slot/name and give it independent note objects for later edits.
  dst.notes = structuredClone(src.notes);
  if (src.triplets) dst.triplets = structuredClone(src.triplets);
  state.synth.setSong(state.song);
  state.rhythmRestAnchor = null;
  state.lastWrittenStep = null;
  state.lastWrittenPitch = null;
  state.penCapacityAt = null;
  if (state.inputMode === "rhythm") {
    state.rhythmNoteIndex = Math.max(0, findGlobalEventIndex(
      state.song, state.activeChannel, index, state.cursorStep,
    ));
  }
  const order = state.song.order;
  const needsOrderSlot = !order.includes(index);
  const orderIncomplete = needsOrderSlot && order.length >= MAX_ORDER_LENGTH;
  if (needsOrderSlot && !orderIncomplete) {
    order.push(index);
    state.orderPageAnchor = order.length - 1;
  }
  setStatus(state, orderIncomplete ? status.orderIncomplete : status.duplicatedPattern(from, to),
    orderIncomplete ? "warn" : "ok");
}

export function appendOrderPattern(state: AppState): void {
  const order = state.song.order;
  if (order.length >= MAX_ORDER_LENGTH) {
    setStatus(state, state.messages.status.orderLimit(MAX_ORDER_LENGTH), "warn");
    return;
  }
  if (!canEditTripletSong(state, draft => { draft.order.push(state.activePattern); })) return;
  state.undo.push(state.song);
  order.push(state.activePattern);
  state.orderPageAnchor = order.length - 1;
  setStatus(state, state.messages.status.orderAdded(`P${state.activePattern + 1}`), "ok");
}

export function removeOrderSlot(state: AppState, index: number): void {
  const order = state.song.order;
  if (order.length <= 1 || index < 0 || index >= order.length) return;
  const current = state.synth.getPlaybackState().orderIndex;
  if (!canEditTripletSong(state, draft => { draft.order.splice(index, 1); })) return;
  state.undo.push(state.song);
  order.splice(index, 1);
  // Preserve the playing entry if an earlier slot was removed; clamp at the end.
  state.synth.setOrderIndex(current - Number(index < current));
  setStatus(state, state.messages.status.orderRemoved(index + 1), "info");
}

export function jumpToOrderSlot(state: AppState, index: number): void {
  const slot = Math.max(0, Math.min(state.song.order.length - 1, index));
  const pattern = state.song.order[slot];
  if (pattern === undefined) return;
  selectPattern(state, pattern);
  state.orderPageAnchor = null;
  state.synth.seekOrderIndex(slot);
  setStatus(state, state.messages.status.orderJumped(slot + 1, `P${pattern + 1}`), "info");
}

export function drawArranger(frame: Frame, rect: Rect, state: AppState): void {
  if (rect.columns < 38 || rect.rows < 4) return;

  paint(frame, rect, { bg: COLORS.bgPanel });
  const inner = drawBox(frame.cells, rect, {
    border: "rounded",
    style: frame.styles.style({ fg: COLORS.border, bg: COLORS.bgPanel }),
    title: " ARRANGEMENT & PATTERNS ",
    titleStyle: frame.styles.style({ fg: COLORS.accentGold, bg: COLORS.bgPanel, bold: true }),
  });
  const pb = state.synth.getPlaybackState();
  const right = inner.x + inner.columns;

  const button = (id: string, x: number, y: number, label: string, fg: `#${string}`, onPress?: () => void): number =>
    x + drawPointerButton(frame, x, y, {
      id: `arranger-${id}`, label, disabled: !onPress,
      style: { fg: onPress ? fg : COLORS.textMuted, bg: COLORS.bgPanel, bold: false }, onPress,
    }) + 1;

  const drawPage = (
    id: string, x: number, y: number, count: number, anchor: number,
    onPage: (anchor: number) => void,
    drawSlot: (index: number, sx: number) => void,
  ): void => {
    const numberWidth = inner.columns >= 52 ? 8 : 0;
    const cellWidth = 6; // Fits all labels, including P128 with its note marker.
    const pageSize = Math.max(1, Math.floor((right - x - 8 - numberWidth) / cellWidth));
    const start = Math.floor(Math.max(0, Math.min(count - 1, anchor)) / pageSize) * pageSize;
    const end = Math.min(count, start + pageSize);
    for (let i = start; i < end; i++) drawSlot(i, x + (i - start) * cellWidth);
    if (numberWidth) {
      const label = `${start + 1}/${count}`;
      text(frame, right - 8 - numberWidth, y, label, { fg: COLORS.textDim, bg: COLORS.bgPanel });
    }
    button(`${id}-prev`, right - 7, y, "[<]", COLORS.accentCyan, start > 0 ? () => onPage(start - pageSize) : undefined);
    button(`${id}-next`, right - 3, y, "[>]", COLORS.accentCyan, end < count ? () => onPage(end) : undefined);
  };

  const orderY = inner.y;
  let x = button("play-mode", inner.x, orderY, state.playMode === "song" ? "[SONG]" : "[PAT ]", COLORS.accentCyan, () => {
    togglePlayMode(state);
    state.orderPageAnchor = null;
  });
  text(frame, x, orderY, "ORDER:", { fg: COLORS.textDim, bg: COLORS.bgPanel });
  x = button("order-add", x + 7, orderY, "[+]", COLORS.accentGreen, () => appendOrderPattern(state));
  x = button("order-remove", x, orderY, "[-]", COLORS.accentRed, () => removeOrderSlot(state, state.song.order.length - 1));
  drawPage("order", x, orderY, state.song.order.length, state.orderPageAnchor ?? pb.orderIndex,
    (start) => { state.orderPageAnchor = start; }, (i, sx) => {
      const index = state.song.order[i];
      const tag = ` P${index + 1} `;
      const playing = pb.playing && state.playMode === "song" && pb.orderIndex === i;
      text(frame, sx, orderY, tag, playing
        ? { fg: COLORS.bgDeep, bg: COLORS.accentGold, bold: true }
        : { fg: index === state.activePattern ? COLORS.accentCyan : COLORS.textMain, bg: COLORS.bgDeep });
      state.hitRegions.push({
        rect: { x: sx, y: orderY, columns: tag.length, rows: 1 },
        onClick: (_x, _y, mouseButton) => {
          if (mouseButton === "right") removeOrderSlot(state, i);
          else if (mouseButton === "left") jumpToOrderSlot(state, i);
        },
      });
    });

  const patternsY = inner.y + 1;
  text(frame, inner.x, patternsY, "PATTERNS:", { fg: COLORS.textDim, bg: COLORS.bgPanel });
  x = button("pattern-add", inner.x + 10, patternsY, "[+]", COLORS.accentGreen, () => addPattern(state));
  x = button("pattern-reset", x, patternsY, "[↺]", COLORS.accentRed, () => requestPatternEdit(state, state.activePattern, "reset"));
  x = button("pattern-copy", x, patternsY, "[←+]", COLORS.accentCyan, () => duplicatePreviousPattern(state));
  drawPage("patterns", x, patternsY, state.song.patterns.length, state.patternPageAnchor ?? state.activePattern,
    (start) => { state.patternPageAnchor = start; }, (i, sx) => {
      const pattern = state.song.patterns[i];
      const hasNotes = patternHasEvents(pattern);
      const tag = ` P${i + 1}${hasNotes ? "•" : " "}`;
      text(frame, sx, patternsY, tag, state.activePattern === i
        ? { fg: COLORS.bgDeep, bg: COLORS.accentCyan, bold: true }
        : { fg: hasNotes ? COLORS.textMain : COLORS.textDim, bg: COLORS.bgDeep });
      state.hitRegions.push({
        rect: { x: sx, y: patternsY, columns: tag.length, rows: 1 },
        onClick: (_x, _y, mouseButton) => {
          if (mouseButton === "right") requestPatternEdit(state, i, "choose");
          else if (mouseButton === "left") {
            selectPattern(state, i);
            setStatus(state, state.messages.status.patternEditing(pattern.id, pattern.name), "info");
          }
        },
      });
    });
}
