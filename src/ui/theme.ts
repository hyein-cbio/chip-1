import { defaultTheme, type Rect, type Theme } from "tui";

export const COLORS = {
  bgDeep: "#0b1020" as const,
  bgPanel: "#111827" as const,
  bgHeader: "#0f172a" as const,
  bgRowAlt: "#141d31" as const,
  bgRowRoot: "#1a2642" as const,
  bgPlayhead: "#1f3256" as const,
  bgCursor: "#334155" as const,
  bgSelected: "#1e293b" as const,
  border: "#334155" as const,
  borderActive: "#38bdf8" as const,
  textMain: "#f8fafc" as const,
  textDim: "#94a3b8" as const,
  textMuted: "#64748b" as const,
  textBeat: "#475569" as const,
  accentCyan: "#00f5d4" as const,
  accentBlue: "#38bdf8" as const,
  accentPink: "#f472b6" as const,
  accentGold: "#fbbf24" as const,
  accentGreen: "#4ade80" as const,
  accentRed: "#f87171" as const,
  accentPurple: "#c084fc" as const,
};

export const CHIP1_THEME: Theme = {
  ...defaultTheme,
  primary: { fg: COLORS.accentCyan, bold: true },
  success: { fg: COLORS.accentGreen, bold: true },
  destructive: { fg: COLORS.accentRed, bold: true },
  muted: { fg: COLORS.textDim },
  highlight: { fg: "#0b1020", bg: COLORS.accentCyan, bold: true },
  selected: { fg: COLORS.accentGold, bold: true },
  heading: { fg: COLORS.accentCyan, bold: true },
  border: { fg: COLORS.border },
  match: { fg: COLORS.accentGold, bold: true },
};

export interface PianoCell {
  step: number;
  pitch: number;
  row: number;
}

export interface HitRegion {
  rect: Rect;
  pianoCell?: PianoCell;
  onClick: (x: number, y: number, button: "left" | "right" | "middle") => void;
  onScroll?: (direction: "up" | "down") => void;
}

export function hitTest(regions: readonly HitRegion[], x: number, y: number): HitRegion | undefined {
  for (let i = regions.length - 1; i >= 0; i--) {
    const r = regions[i].rect;
    if (x >= r.x && x < r.x + r.columns && y >= r.y && y < r.y + r.rows) {
      return regions[i];
    }
  }
  return undefined;
}

export function hitTestScroll(
  regions: readonly HitRegion[],
  x: number,
  y: number,
): HitRegion | undefined {
  for (let i = regions.length - 1; i >= 0; i--) {
    const region = regions[i];
    if (!region.onScroll) continue;
    const r = region.rect;
    if (x >= r.x && x < r.x + r.columns && y >= r.y && y < r.y + r.rows) {
      return region;
    }
  }
  return undefined;
}
