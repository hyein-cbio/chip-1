import { drawBox, type Frame, paint, type Rect, text } from "tui";
import { getActivePattern, setStatus, type AppState } from "./state.ts";
import { COLORS } from "./theme.ts";

export function drawArranger(frame: Frame, rect: Rect, state: AppState): void {
  if (rect.columns < 20 || rect.rows < 3) return;

  paint(frame, rect, { bg: COLORS.bgPanel });
  const inner = drawBox(frame.cells, rect, {
    border: "rounded",
    style: frame.styles.style({ fg: COLORS.border, bg: COLORS.bgPanel }),
    title: " ARRANGEMENT & PATTERNS ",
    titleStyle: frame.styles.style({ fg: COLORS.accentGold, bg: COLORS.bgPanel, bold: true }),
  });

  const y = inner.y;
  const pb = state.synth.getPlaybackState();
  let x = inner.x + 1;

  // Mode toggle pill: [SONG] or [PAT]
  const modeLabel = state.playMode === "song" ? "[SONG]" : "[PAT ]";
  text(frame, x, y, modeLabel, {
    fg: COLORS.bgDeep,
    bg: state.playMode === "song" ? COLORS.accentPurple : COLORS.accentBlue,
    bold: true,
  });
  state.hitRegions.push({
    rect: { x, y, columns: modeLabel.length, rows: 1 },
    onClick: () => {
      state.playMode = state.playMode === "song" ? "pattern" : "song";
      state.synth.setPlayMode(state.playMode);
      setStatus(
        state,
        state.playMode === "song" ? "Song Mode (plays full order)" : "Pattern Loop Mode",
        "info",
      );
    },
  });
  x += modeLabel.length + 1;

  // Song Order slots
  text(frame, x, y, "ORDER:", { fg: COLORS.textDim, bg: COLORS.bgPanel });
  x += 7;

  const maxOrderRight = inner.x + Math.floor(inner.columns * 0.58);
  for (let i = 0; i < state.song.order.length; i++) {
    const patIdx = state.song.order[i];
    const tag = `P${patIdx + 1}`;
    if (x + tag.length + 2 >= maxOrderRight) {
      text(frame, x, y, "…", { fg: COLORS.textMuted, bg: COLORS.bgPanel });
      x += 2;
      break;
    }
    const isPlayingSlot = pb.playing && state.playMode === "song" && pb.orderIndex === i;
    const isCurrentPat = patIdx === state.activePattern;
    const style = isPlayingSlot
      ? { fg: COLORS.bgDeep, bg: COLORS.accentGold, bold: true }
      : isCurrentPat
        ? { fg: COLORS.accentCyan, bg: COLORS.bgSelected, bold: true }
        : { fg: COLORS.textMain, bg: COLORS.bgDeep };

    text(frame, x, y, ` ${tag} `, style);
    const slotIdx = i;
    state.hitRegions.push({
      rect: { x, y, columns: tag.length + 2, rows: 1 },
      onClick: (_mx, _my, button) => {
        if (button === "right" && state.song.order.length > 1) {
          state.undo.push(state.song);
          state.song.order.splice(slotIdx, 1);
          setStatus(state, `Removed slot #${slotIdx + 1} from song order`, "info");
        } else {
          state.activePattern = patIdx;
          state.synth.setActivePattern(patIdx);
          state.synth.setOrderIndex(slotIdx);
          setStatus(state, `Jumped to order #${slotIdx + 1} (${tag})`, "info");
        }
      },
    });
    x += tag.length + 3;
  }

  // [+] and [-] order buttons
  if (x + 7 < maxOrderRight + 8) {
    text(frame, x, y, "[+]", { fg: COLORS.accentGreen, bg: COLORS.bgPanel, bold: true });
    state.hitRegions.push({
      rect: { x, y, columns: 3, rows: 1 },
      onClick: () => {
        if (state.song.order.length < 32) {
          state.undo.push(state.song);
          state.song.order.push(state.activePattern);
          setStatus(state, `Appended P${state.activePattern + 1} to Song Order`, "ok");
        }
      },
    });
    x += 4;

    text(frame, x, y, "[-]", { fg: COLORS.accentRed, bg: COLORS.bgPanel, bold: true });
    state.hitRegions.push({
      rect: { x, y, columns: 3, rows: 1 },
      onClick: () => {
        if (state.song.order.length > 1) {
          state.undo.push(state.song);
          state.song.order.pop();
          setStatus(state, "Removed last slot from Song Order", "info");
        }
      },
    });
  }

  // Right side: Pattern Bank selector P1..P6
  const patCount = state.song.patterns.length;
  const bankWidth = patCount * 5 + 9;
  let px = Math.max(maxOrderRight + 2, inner.x + inner.columns - bankWidth - 1);
  if (px + 10 < inner.x + inner.columns) {
    text(frame, px, y, "PATTERNS:", { fg: COLORS.textDim, bg: COLORS.bgPanel });
    px += 10;
    for (let i = 0; i < patCount; i++) {
      if (px + 4 > inner.x + inner.columns) break;
      const p = state.song.patterns[i];
      const hasNotes = p.notes.some((n) => n.length > 0);
      const isSelected = state.activePattern === i;
      const isPlayingPat = pb.playing && pb.patternIndex === i;
      const dot = hasNotes ? "•" : " ";
      const label = `P${i + 1}${dot}`;
      const style = isSelected
        ? { fg: COLORS.bgDeep, bg: COLORS.accentCyan, bold: true }
        : isPlayingPat
          ? { fg: COLORS.bgDeep, bg: COLORS.accentGold, bold: true }
          : hasNotes
            ? { fg: COLORS.textMain, bg: COLORS.bgSelected }
            : { fg: COLORS.textMuted, bg: COLORS.bgDeep };

      text(frame, px, y, ` ${label}`, style);
      const patIndex = i;
      state.hitRegions.push({
        rect: { x: px, y, columns: 4, rows: 1 },
        onClick: () => {
          state.activePattern = patIndex;
          state.synth.setActivePattern(patIndex);
          const cur = getActivePattern(state);
          setStatus(state, `Editing ${cur.id}: ${cur.name}`, "info");
        },
      });
      px += 5;
    }
  }
}
