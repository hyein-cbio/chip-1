import { drawBox, drawMeter, type Frame, paint, type Rect, Slider, Tabs, text, truncate, widthOf } from "tui";
import { CHIP_ENGINE_MAP, type ChannelId } from "../model/types.ts";
import { selectChannel, toggleChannelMix, toggleGhostNotes } from "./actions.ts";
import { drawPointerButton, drawPointerSwitch } from "./controls.ts";
import { drawOscilloscope } from "./oscilloscope.ts";
import { setStatus, type AppState } from "./state.ts";
import { COLORS } from "./theme.ts";

const CHANNEL_TABS = ([0, 1, 2, 3] as const).map(id => ({ id, value: String(id), label: `F${id + 1}` }));
const SWING_STOPS = [0, 0.04, 0.08, 0.14, 0.2] as const;

function drawSwing(frame: Frame, rect: Rect, state: AppState): void {
  const savedSwing = state.song.swing;
  const last = SWING_STOPS.length - 1;
  // Position non-preset values between the stops; only pointer input snaps the saved value.
  const next = SWING_STOPS.findIndex(stop => stop >= savedSwing);
  const value = next < 0 ? last : next === 0 ? 0 :
    (next - 1) + (savedSwing - SWING_STOPS[next - 1]) / (SWING_STOPS[next] - SWING_STOPS[next - 1]);
  const m = state.messages.mixer;
  Slider.Root(frame, {
    id: "mixer-swing", label: m.swing, value, min: 0, max: last, step: 1, focusable: false,
    // Reserve the same readout width throughout a drag so the track never shifts.
    format: () => `${Number((savedSwing * 100).toFixed(1))}%`.padStart(5),
    style: { fg: COLORS.accentGold, bg: COLORS.bgPanel },
    onValueChange: (index, details) => {
      const action = details.key?.mouse?.action;
      if (action === "press") {
        state.noteDrag = null;
        state.swingDrag = true;
      }
      if (!state.swingDrag || (action !== "press" && action !== "drag")) {
        details.cancel();
        return;
      }
      const swing = SWING_STOPS[index];
      if (swing !== state.song.swing) {
        state.song.swing = swing;
        state.synth.setSong(state.song);
        setStatus(state, m.swingChanged(Math.round(swing * 100)));
      }
    },
  }, slider => Slider.Content(slider, rect));
}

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

  // Use the existing mixer rows as vertical tabs instead of adding a duplicate channel strip.
  Tabs.Root(frame, {
    id: "mixer-channels", items: CHANNEL_TABS, value: String(state.activeChannel), focusable: false,
    onValueChange: (value) => {
      const tab = CHANNEL_TABS.find(item => item.value === value);
      if (tab) selectChannel(state, tab.id);
    },
  }, tabs => Tabs.List(tabs, inner, list => {
    for (const tab of CHANNEL_TABS) {
      y += drawChannel(frame, { ...inner, y, rows: inner.y + inner.rows - y }, state, tab.id,
        tab.id === 3 || inner.rows < 22, anySolo,
        (row, draw) => Tabs.Item(list, row, draw, tab));
    }
  }));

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

    // Keep the chip/ghost controls and Swing visible even in a standard 24-row terminal.
    const footerLines = remRows >= 10 ? 3 : 2;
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
      const chipWidth = drawPointerButton(frame, inner.x + 1, y, {
        id: "mixer-chip", label: chipTag,
        style: { fg: COLORS.accentPurple, bg: COLORS.bgPanel, bold: true },
        onPress: () => { state.dialog = "chip"; },
      });
      const ghostLabels = { switchOn: "GHOST:ON", switchOff: "GHOST:OFF" };
      const gx = inner.x + inner.columns - (state.showGhostNotes ? ghostLabels.switchOn : ghostLabels.switchOff).length - 1;
      if (gx > inner.x + 1 + chipWidth) {
        drawPointerSwitch(frame, gx, y, {
          id: "mixer-ghost", checked: state.showGhostNotes, glyphs: ghostLabels,
          style: { fg: state.showGhostNotes ? COLORS.accentPink : COLORS.textMuted, bg: COLORS.bgPanel, bold: false },
          onCheckedChange: () => toggleGhostNotes(state),
        });
      }
      y++;
    }
    if (y < inner.y + inner.rows) {
      drawSwing(frame, { x: inner.x + 1, y, columns: inner.columns - 2, rows: 1 }, state);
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

function drawChannel(
  frame: Frame, inner: Rect, state: AppState, chId: ChannelId, compact: boolean, anySolo: boolean,
  tab: (row: Rect, draw: () => void) => void,
): number {
  if (inner.rows < 2) return 0;
  const { x, y, columns } = inner;
  const ch = state.song.channels[chId];
  const isActive = state.activeChannel === chId;
  const audible = anySolo ? ch.solo : !ch.muted;
  const rowBg = isActive ? COLORS.bgSelected : COLORS.bgPanel;
  paint(frame, { x, y, columns, rows: 2 }, { bg: rowBg });

  const titleRow = { x, y, columns, rows: 1 };
  tab(titleRow, () => {
    const title = `${isActive ? "▸" : " "}F${chId + 1} ${ch.name}`;
    const aw = frame.cells.ambiguousWidth;
    text(frame, x, y, title, { fg: audible ? ch.color : COLORS.textMuted, bg: rowBg, bold: isActive }, titleRow);
    const maxPatchLen = columns - widthOf(title, aw) - 2;
    if (maxPatchLen >= 4) {
      const patch = truncate(state.synth.describeChannelPatch(chId), maxPatchLen, "…", aw);
      text(frame, x + columns - widthOf(patch, aw) - 1, y, patch,
        { fg: isActive ? COLORS.textMain : COLORS.textDim, bg: rowBg }, titleRow);
    }
  });

  const meterCols = Math.max(4, columns - 10);
  const meterRect: Rect = { x: x + 2, y: y + 1, columns: meterCols, rows: 1 };
  const level = audible ? state.synth.channelLevels[chId] ?? 0 : 0;
  drawMeter(frame, meterRect, level, {
    style: { fg: audible ? ch.color : COLORS.textMuted, bg: rowBg },
    track: { fg: "#23304a", bg: rowBg },
  });

  state.hitRegions.push({
    rect: { x, y: y + 1, columns: meterCols + 2, rows: 1 },
    onClick: () => selectChannel(state, chId),
  });

  for (const [control, label, accent, offset] of [
    ["muted", "[M]", COLORS.accentRed, 7],
    ["solo", "[S]", COLORS.accentGold, 3],
  ] as const) {
    drawPointerSwitch(frame, x + columns - offset, y + 1, {
      id: `mixer-${chId}-${control}`, checked: ch[control],
      glyphs: { switchOn: label, switchOff: label },
      style: ch[control]
        ? { fg: COLORS.bgDeep, bg: accent, bold: true }
        : { fg: COLORS.textDim, bg: rowBg, bold: false },
      onCheckedChange: () => toggleChannelMix(state, chId, control),
    });
  }
  return compact ? 2 : 3;
}