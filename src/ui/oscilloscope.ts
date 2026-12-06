import { createCanvas, drawCanvas, type Frame, type Rect, text } from "tui";
import { COLORS } from "./theme.ts";

const scopeCanvas = createCanvas("braille");

function hexToRgbInt(hex: string): number {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  const n = parseInt(clean, 16);
  return Number.isNaN(n) ? 0x00f5d4 : n;
}

/**
 * Renders a crisp real-time Braille oscilloscope waveform inside `rect`
 * driven directly by ChipSynth's live output sample buffer.
 */
export function drawOscilloscope(
  frame: Frame,
  rect: Rect,
  samples: Float32Array,
  colorHex: string,
  isPlaying: boolean,
): void {
  if (rect.columns < 4 || rect.rows < 2) return;

  scopeCanvas.resize(rect.columns, rect.rows);
  scopeCanvas.clear();

  const w = scopeCanvas.width;
  const h = scopeCanvas.height;
  const midY = Math.floor((h - 1) / 2);

  // Subtle dashed center reference axis
  const axisColor = 0x263554;
  for (let x = 0; x < w; x += 3) {
    scopeCanvas.set(x, midY, axisColor);
  }

  const waveColor = hexToRgbInt(colorHex);
  const count = samples.length;
  if (count >= 2) {
    let prevX = 0;
    let prevY = midY;
    for (let x = 0; x < w; x++) {
      const idx = Math.min(count - 1, Math.floor((x / Math.max(1, w - 1)) * (count - 1)));
      const s = Math.max(-1, Math.min(1, samples[idx] ?? 0));
      const y = Math.max(0, Math.min(h - 1, Math.round(midY - s * (midY - 0.5))));
      if (x === 0) {
        scopeCanvas.set(x, y, waveColor);
      } else {
        scopeCanvas.line(prevX, prevY, x, y, waveColor);
      }
      prevX = x;
      prevY = y;
    }
  }

  drawCanvas(frame, rect, scopeCanvas);

  if (!isPlaying) {
    const label = " READY ";
    if (rect.columns > label.length + 2) {
      const lx = rect.x + Math.floor((rect.columns - label.length) / 2);
      text(frame, lx, rect.y + rect.rows - 1, label, { fg: COLORS.textMuted }, rect);
    }
  }
}
