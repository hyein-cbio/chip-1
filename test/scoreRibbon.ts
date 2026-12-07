import assert from "node:assert/strict";
import type { createTestApp } from "tui";

/** Locate a one-cell duration and degree aligned in the melodic score ribbon. */
export function findScoreNote(app: ReturnType<typeof createTestApp>, duration: string, degree: string): { x: number; y: number } {
  const mml = app.find("[^M:MML]");
  assert.ok(mml, "the score ribbon is visible");
  const y = mml.y + 1;
  for (let x = 0; x < mml.x; x++) {
    if (app.cell(x, y - 1).text === duration && app.cell(x, y).text === degree) return { x, y };
  }
  throw new Error(`Missing aligned score note: ${duration} / ${degree}`);
}
