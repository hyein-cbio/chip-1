import { drawBox, type Frame, paint, type Rect, text } from "tui";
import { createEmptyPattern, MAX_ORDER_LENGTH, MAX_PATTERNS } from "../model/types.ts";
import { setStatus, type AppState } from "./state.ts";
import { COLORS } from "./theme.ts";

function selectPattern(state: AppState, index: number): void {
  state.activePattern = index;
  state.patternPageAnchor = null;
  state.synth.setActivePattern(index);
  state.cursorStep = 0;
  state.lastWrittenStep = null;
  state.penRelation = "auto";
}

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

export function appendOrderPattern(state: AppState): void {
  const order = state.song.order;
  if (order.length >= MAX_ORDER_LENGTH) {
    setStatus(state, state.messages.status.orderLimit(MAX_ORDER_LENGTH), "warn");
    return;
  }
  state.undo.push(state.song);
  order.push(state.activePattern);
  state.orderPageAnchor = order.length - 1;
  setStatus(state, `Added P${state.activePattern + 1} to Song Order`, "ok");
}

export function removeOrderSlot(state: AppState, index: number): void {
  const order = state.song.order;
  if (order.length <= 1 || index < 0 || index >= order.length) return;
  const current = state.synth.getPlaybackState().orderIndex;
  state.undo.push(state.song);
  order.splice(index, 1);
  // Preserve the playing entry if an earlier slot was removed; clamp at the end.
  state.synth.setOrderIndex(current - Number(index < current));
  setStatus(state, `Removed slot #${index + 1} from song order`, "info");
}

export function jumpToOrderSlot(state: AppState, index: number): void {
  const slot = Math.max(0, Math.min(state.song.order.length - 1, index));
  const pattern = state.song.order[slot];
  if (pattern === undefined) return;
  selectPattern(state, pattern);
  state.orderPageAnchor = null;
  state.synth.setOrderIndex(slot);
  setStatus(state, `Jumped to order #${slot + 1} (P${pattern + 1})`, "info");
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

  const button = (x: number, y: number, label: string, fg: `#${string}`, onClick?: () => void): number => {
    text(frame, x, y, label, { fg: onClick ? fg : COLORS.textMuted, bg: COLORS.bgPanel });
    if (onClick) state.hitRegions.push({ rect: { x, y, columns: label.length, rows: 1 }, onClick });
    return x + label.length + 1;
  };

  const drawPage = (
    x: number, y: number, count: number, anchor: number,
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
    button(right - 7, y, "[<]", COLORS.accentCyan, start > 0 ? () => onPage(start - pageSize) : undefined);
    button(right - 3, y, "[>]", COLORS.accentCyan, end < count ? () => onPage(end) : undefined);
  };

  const orderY = inner.y;
  let x = button(inner.x, orderY, state.playMode === "song" ? "[SONG]" : "[PAT ]", COLORS.accentCyan, () => {
    state.playMode = state.playMode === "song" ? "pattern" : "song";
    state.synth.setPlayMode(state.playMode);
    state.orderPageAnchor = null;
    setStatus(state, state.playMode === "song" ? "Song Mode (plays full order)" : "Pattern Loop Mode", "info");
  });
  text(frame, x, orderY, "ORDER:", { fg: COLORS.textDim, bg: COLORS.bgPanel });
  x = button(x + 7, orderY, "[+]", COLORS.accentGreen, () => appendOrderPattern(state));
  x = button(x, orderY, "[-]", COLORS.accentRed, () => removeOrderSlot(state, state.song.order.length - 1));
  drawPage(x, orderY, state.song.order.length, state.orderPageAnchor ?? pb.orderIndex,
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
  x = button(inner.x + 10, patternsY, "[+]", COLORS.accentGreen, () => addPattern(state));
  drawPage(x, patternsY, state.song.patterns.length, state.patternPageAnchor ?? state.activePattern,
    (start) => { state.patternPageAnchor = start; }, (i, sx) => {
      const pattern = state.song.patterns[i];
      const hasNotes = pattern.notes.some((notes) => notes.length > 0);
      const tag = ` P${i + 1}${hasNotes ? "•" : " "}`;
      text(frame, sx, patternsY, tag, state.activePattern === i
        ? { fg: COLORS.bgDeep, bg: COLORS.accentCyan, bold: true }
        : { fg: hasNotes ? COLORS.textMain : COLORS.textDim, bg: COLORS.bgDeep });
      state.hitRegions.push({
        rect: { x: sx, y: patternsY, columns: tag.length, rows: 1 },
        onClick: (_x, _y, mouseButton) => {
          if (mouseButton !== "left") return;
          selectPattern(state, i);
          setStatus(state, `Editing ${pattern.id}: ${pattern.name}`, "info");
        },
      });
    });
}
