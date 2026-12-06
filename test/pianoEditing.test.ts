import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestApp } from "tui";
import { createBlankSong } from "../src/model/presets.ts";
import { findNoteAt } from "../src/model/project.ts";
import { createChip1App, type Chip1Controller } from "../src/ui/app.ts";
import { COLORS } from "../src/ui/theme.ts";

function pianoCellAt(ctrl: Chip1Controller, step: number, pitch: number): { x: number; y: number } {
  const region = ctrl.state.hitRegions.find((r) => r.pianoCell?.step === step && r.pianoCell.pitch === pitch);
  assert.ok(region, `visible piano cell at step ${step}, pitch ${pitch}`);
  return { x: region.rect.x, y: region.rect.y };
}

function mouseReport(code: number, { x, y }: { x: number; y: number }, end = "M"): string {
  return `\x1b[<${code};${x + 1};${y + 1}${end}`;
}

describe("Piano roll note dragging", () => {
  it("previews a diagonal drag from a note body and commits one undoable move", async (t) => {
    const song = createBlankSong();
    const original = { step: 2, pitch: 72, length: 3, velocity: 0.61 };
    song.patterns[0].notes[0].push({ ...original });
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
    t.after(() => ctrl.dispose());
    await ctrl.initChip();
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
    const source = pianoCellAt(ctrl, 3, 72);
    const drop = pianoCellAt(ctrl, 8, 74);
    const destination = pianoCellAt(ctrl, 7, 74);
    assert.ok(drop.y < source.y, "the higher visible pitch is above the source");

    app.input(mouseReport(0, source) + mouseReport(32, drop));
    assert.deepEqual(ctrl.state.song.patterns[0].notes[0], [original]);
    assert.equal(ctrl.state.undo.canUndo, false);
    assert.equal(app.cell(destination.x, destination.y).bg, COLORS.accentCyan);
    app.input(mouseReport(0, drop, "m"));
    const moved = { ...original, step: 7, pitch: 74 };
    assert.deepEqual(ctrl.state.song.patterns[0].notes[0], [moved]);
    assert.equal(ctrl.state.cursorStep, 7);
    app.press("ctrl+z");
    assert.deepEqual(ctrl.state.song.patterns[0].notes[0], [original]);
    assert.equal(ctrl.state.undo.canUndo, false);
    app.press("ctrl+y");
    assert.deepEqual(ctrl.state.song.patterns[0].notes[0], [moved]);
  });

  it("preserves clicks and ignores colliding, out-of-bounds, and canceled drags", async (t) => {
    const song = createBlankSong();
    const original = [
      { step: 2, pitch: 72, length: 3, velocity: 0.7 },
      { step: 8, pitch: 76, length: 2, velocity: 0.9 },
    ];
    song.patterns[0].notes[0] = structuredClone(original);
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
    t.after(() => ctrl.dispose());
    await ctrl.initChip();
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
    const source = pianoCellAt(ctrl, 2, 72);
    const free = pianoCellAt(ctrl, 4, 74);
    for (const target of [pianoCellAt(ctrl, 6, 74), pianoCellAt(ctrl, 14, 72), { x: 0, y: 0 }]) {
      app.input(mouseReport(0, source) + mouseReport(32, target) + mouseReport(0, target, "m"));
    }
    app.input(mouseReport(0, source) + mouseReport(32, free) + mouseReport(32, source) + mouseReport(0, source, "m"));
    app.input(mouseReport(0, source) + mouseReport(32, free));
    app.press("escape");
    app.input(mouseReport(0, free, "m"));
    assert.deepEqual(ctrl.state.song.patterns[0].notes[0], original);
    assert.equal(ctrl.state.undo.canUndo, false);

    app.click(source.x, source.y);
    assert.deepEqual(ctrl.state.song.patterns[0].notes[0], [original[1]]);
    app.click(free.x, free.y);
    assert.equal(findNoteAt(ctrl.state.song.patterns[0].notes[0], 4, 74)?.step, 4);
    app.input(mouseReport(2, free) + mouseReport(2, free, "m"));
    assert.deepEqual(ctrl.state.song.patterns[0].notes[0], [original[1]]);
  });

  it("moves drum hits into another lane without erasing simultaneous hits", async (t) => {
    const song = createBlankSong();
    const hit = { step: 2, pitch: 0, length: 1, velocity: 0.8 };
    const other = { ...hit, step: 6, pitch: 2 };
    song.patterns[0].notes[3] = [hit, other];
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
    t.after(() => ctrl.dispose());
    await ctrl.initChip();
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
    app.press("f4");
    const source = pianoCellAt(ctrl, 2, 0);
    const occupied = pianoCellAt(ctrl, 6, 2);
    app.input(mouseReport(0, source) + mouseReport(32, occupied) + mouseReport(0, occupied, "m"));
    assert.equal(ctrl.state.undo.canUndo, false);
    const drop = pianoCellAt(ctrl, 6, 1);
    app.input(mouseReport(0, source) + mouseReport(32, drop) + mouseReport(0, drop, "m"));
    assert.deepEqual(ctrl.state.song.patterns[0].notes[3], [{ step: 6, pitch: 1, length: 1, velocity: 0.8 }, other]);
  });
});
