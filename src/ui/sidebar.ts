import { drawBox, drawMeter, type Frame, paint, type Rect, text } from "tui";
import { CHIP_ENGINE_MAP, type ChannelId } from "../model/types.ts";
import { drawOscilloscope } from "./oscilloscope.ts";
import { focusChannelRegister, setStatus, type AppState } from "./state.ts";
import { COLORS } from "./theme.ts";

export function drawSidebar(frame: Frame, rect: Rect, state: AppState): void {
  if (rect.columns < 16 || rect.rows < 10) return;

  paint(frame, rect, { bg: COLORS.bgPanel });
  const chipInfo = CHIP_ENGINE_MAP[state.song.chip] ?? CHIP_ENGINE_MAP.nes;
  const inner = drawBox(frame.cells, rect, {
    border: "rounded",
    style: frame.styles.style({ fg: COLORS.border, bg: COLORS.bgPanel }),
    title: ` MIXER · ${chipInfo.shortName} `,
    titleStyle: frame.styles.style({ fg: COLORS.accentCyan, bg: COLORS.bgPanel, bold: true }),
  });

  let y = inner.y;
  const anySolo = state.song.channels.some((c) => c.solo);

  for (let i = 0; i < 4; i++) {
    const chId = i as ChannelId;
    const ch = state.song.channels[chId];
    if (y + 1 >= inner.y + inner.rows) break;

    const isActive = state.activeChannel === chId;
    const audible = anySolo ? ch.solo : !ch.muted;
    const rowBg = isActive ? COLORS.bgSelected : COLORS.bgPanel;

    paint(frame, { x: inner.x, y, columns: inner.columns, rows: 2 }, { bg: rowBg });

    const marker = isActive ? "▸" : " ";
    const patch = state.synth.describeChannelPatch(chId);
    const titleStr = `${marker}F${chId + 1} ${ch.name}`;
    text(
      frame,
      inner.x,
      y,
      titleStr,
      {
        fg: audible ? ch.color : COLORS.textMuted,
        bg: rowBg,
        bold: isActive,
      },
      { x: inner.x, y, columns: inner.columns, rows: 1 },
    );

    const maxPatchLen = Math.max(0, inner.columns - titleStr.length - 2);
    if (maxPatchLen >= 4) {
      const shownPatch = patch.slice(0, maxPatchLen);
      const patchX = inner.x + inner.columns - shownPatch.length - 1;
      text(
        frame,
        patchX,
        y,
        shownPatch,
        { fg: isActive ? COLORS.textMain : COLORS.textDim, bg: rowBg },
        { x: inner.x, y, columns: inner.columns, rows: 1 },
      );
    }

    state.hitRegions.push({
      rect: { x: inner.x, y, columns: inner.columns, rows: 1 },
      onClick: () => {
        state.activeChannel = chId;
        state.lastWrittenStep = null;
        focusChannelRegister(state);
        setStatus(state, `CH${chId + 1} ${ch.name} (${patch})`, "info");
      },
    });

    const btnWidth = 8;
    const meterCols = Math.max(4, inner.columns - btnWidth - 2);
    const meterRect: Rect = { x: inner.x + 2, y: y + 1, columns: meterCols, rows: 1 };
    const level = audible ? state.synth.channelLevels[chId] ?? 0 : 0;

    drawMeter(frame, meterRect, level, {
      style: { fg: audible ? ch.color : COLORS.textMuted, bg: rowBg },
      track: { fg: "#23304a", bg: rowBg },
    });

    state.hitRegions.push({
      rect: { x: inner.x, y: y + 1, columns: meterCols + 2, rows: 1 },
      onClick: () => {
        state.activeChannel = chId;
        state.lastWrittenStep = null;
        focusChannelRegister(state);
      },
    });

    const muteX = inner.x + inner.columns - 7;
    const soloX = inner.x + inner.columns - 3;

    text(
      frame,
      muteX,
      y + 1,
      "[M]",
      ch.muted
        ? { fg: COLORS.bgDeep, bg: COLORS.accentRed, bold: true }
        : { fg: COLORS.textDim, bg: rowBg },
    );
    state.hitRegions.push({
      rect: { x: muteX, y: y + 1, columns: 3, rows: 1 },
      onClick: () => {
        ch.muted = !ch.muted;
        setStatus(state, `${ch.name} ${ch.muted ? "muted" : "unmuted"}`, "info");
      },
    });

    text(
      frame,
      soloX,
      y + 1,
      "[S]",
      ch.solo
        ? { fg: COLORS.bgDeep, bg: COLORS.accentGold, bold: true }
        : { fg: COLORS.textDim, bg: rowBg },
    );
    state.hitRegions.push({
      rect: { x: soloX, y: y + 1, columns: 3, rows: 1 },
      onClick: () => {
        ch.solo = !ch.solo;
        setStatus(state, `${ch.name} solo ${ch.solo ? "ON" : "OFF"}`, "info");
      },
    });

    y += 2;
    if (inner.rows >= 22 && i < 3) {
      y += 1;
    }
  }

  const remRows = inner.y + inner.rows - y;
  if (remRows >= 6) {
    text(frame, inner.x, y, "─".repeat(inner.columns), { fg: COLORS.border, bg: COLORS.bgPanel });
    y++;

    const activeCh = state.song.channels[state.activeChannel];
    text(frame, inner.x + 1, y, "SCOPE", {
      fg: COLORS.accentCyan,
      bg: COLORS.bgPanel,
      bold: true,
    });
    const volPct = `${Math.round(activeCh.volume * 100)}%`;
    text(
      frame,
      inner.x + inner.columns - volPct.length - 5,
      y,
      `VOL ${volPct}`,
      { fg: COLORS.textDim, bg: COLORS.bgPanel },
    );
    y++;

    const footerLines = remRows >= 10 ? 3 : 1;
    const scopeHeight = Math.max(2, inner.y + inner.rows - y - footerLines);
    const scopeRect: Rect = {
      x: inner.x + 1,
      y,
      columns: Math.max(4, inner.columns - 2),
      rows: scopeHeight,
    };

    const pb = state.synth.getPlaybackState();
    drawOscilloscope(
      frame,
      scopeRect,
      state.synth.getScopeSamples(128),
      activeCh.color,
      pb.playing || state.synth.isActiveSound(),
    );
    y += scopeHeight;

    if (y < inner.y + inner.rows) {
      const chipTag = `CHIP:${chipInfo.shortName}`;
      text(frame, inner.x + 1, y, chipTag, {
        fg: COLORS.accentPurple,
        bg: COLORS.bgPanel,
        bold: true,
      });
      state.hitRegions.push({
        rect: { x: inner.x + 1, y, columns: chipTag.length, rows: 1 },
        onClick: () => {
          state.dialog = "chip";
        },
      });
      const ghostStr = `GHOST:${state.showGhostNotes ? "ON" : "OFF"}`;
      const gx = inner.x + inner.columns - ghostStr.length - 1;
      if (gx > inner.x + 1 + chipTag.length) {
        text(frame, gx, y, ghostStr, {
          fg: state.showGhostNotes ? COLORS.accentPink : COLORS.textMuted,
          bg: COLORS.bgPanel,
        });
        state.hitRegions.push({
          rect: { x: gx, y, columns: ghostStr.length, rows: 1 },
          onClick: () => {
            state.showGhostNotes = !state.showGhostNotes;
            setStatus(state, `Ghost notes ${state.showGhostNotes ? "ON" : "OFF"}`, "info");
          },
        });
      }
      y++;
    }
    if (y < inner.y + inner.rows) {
      const swingPct = Math.round(state.song.swing * 100);
      const swingStr = `SWING:${swingPct}%`;
      text(frame, inner.x + 1, y, swingStr, { fg: COLORS.accentGold, bg: COLORS.bgPanel });
      state.hitRegions.push({
        rect: { x: inner.x + 1, y, columns: swingStr.length, rows: 1 },
        onClick: () => {
          const levels = [0, 0.04, 0.08, 0.14, 0.2];
          const idx = levels.findIndex((v) => Math.abs(v - state.song.swing) < 0.01);
          state.song.swing = levels[(idx + 1) % levels.length];
          setStatus(state, `Swing → ${Math.round(state.song.swing * 100)}%`, "info");
        },
      });
      const hint = "[^R]Riff [^I]Chip";
      const hx = inner.x + inner.columns - hint.length - 1;
      if (hx > inner.x + 1 + swingStr.length) {
        text(frame, hx, y, hint, { fg: COLORS.textMuted, bg: COLORS.bgPanel });
      }
      y++;
    }
    if (y < inner.y + inner.rows) {
      text(
        frame,
        inner.x + 1,
        y,
        `OUT: ${state.audio.statusMessage}`,
        {
          fg: state.audio.backend === "silent" ? COLORS.accentGold : COLORS.accentGreen,
          bg: COLORS.bgPanel,
        },
        { x: inner.x, y, columns: inner.columns, rows: 1 },
      );
    }
  }
}
