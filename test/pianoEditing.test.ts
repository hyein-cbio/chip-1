import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestApp } from "tui";
import { createBlankSong } from "../src/model/presets.ts";
import { findNoteAt } from "../src/model/project.ts";
import { createEmptyPattern } from "../src/model/types.ts";
import { createChip1App, type Chip1Controller } from "../src/ui/app.ts";
import { getChannelRows } from "../src/ui/state.ts";
import { COLORS } from "../src/ui/theme.ts";

function pianoCellAt(ctrl: Chip1Controller, step: number, pitch: number): { x: number; y: number } {
  const region = ctrl.state.hitRegions.find((r) => r.pianoCell?.step === step && r.pianoCell.pitch === pitch);
  assert.ok(region, `visible piano cell at step ${step}, pitch ${pitch}`);
  return { x: region.rect.x, y: region.rect.y };
}

function mouseReport(code: number, { x, y }: { x: number; y: number }, end = "M"): string {
  return `\x1b[<${code};${x + 1};${y + 1}${end}`;
}

describe("Piano roll editing and pattern management", () => {
  it("reveals only accidentals used in the selected part with a seven-note scale locked", (t) => {
    const song = createBlankSong();
    song.patterns[1].notes[0].push({ step: 0, pitch: 73, length: 2, velocity: 0.7 });
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
    t.after(() => ctrl.dispose());
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 30 });
    const rows = () => getChannelRows(ctrl.state);
    assert.equal(rows().includes(75), false);
    app.type("1£3"); // C5, lowered third (Eb5), E5
    assert.equal(ctrl.state.scaleLock, true);
    assert.equal(findNoteAt(song.patterns[0].notes[0], 2, 75)?.pitch, 75);
    assert.equal(rows().includes(75), true);
    assert.equal(rows().includes(87), false); // The same accidental in an unused octave stays hidden.
    assert.equal(rows().includes(73), false); // An accidental from P2 stays hidden here.
    const accidental = pianoCellAt(ctrl, 2, 75);
    assert.equal(app.cell(accidental.x, accidental.y).text, "█");
    app.input(mouseReport(2, accidental) + mouseReport(2, accidental, "m"));
    assert.equal(rows().includes(75), false);
    app.press("ctrl+z");
    assert.equal(rows().includes(75), true);
    app.press("ctrl+l");
    assert.equal(rows().includes(73), true);
  });

  it("keeps locked pentatonic rows strict", (t) => {
    const song = createBlankSong();
    song.rootNote = 2;
    song.scale = "pentMaj";
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
    t.after(() => ctrl.dispose());
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 30 });
    app.type("17"); // D5, then C#5 (outside D major pentatonic).
    assert.equal(findNoteAt(song.patterns[0].notes[0], 2, 73)?.pitch, 73);
    assert.equal(getChannelRows(ctrl.state).includes(73), false);
    app.press("ctrl+l");
    assert.equal(getChannelRows(ctrl.state).includes(73), true);
  });

  it("preserves wheel and page steps, cursor reveal, and scrollbar geometry", (t) => {
    const ctrl = createChip1App({ initialSong: createBlankSong(), headlessAudio: true });
    t.after(() => ctrl.dispose());
    const { state } = ctrl;
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 26 });
    const offset = () => [state.scrollRow, state.cursorRow];
    const scrollbar = () => {
      const arrow = app.find("▲");
      assert.ok(arrow);
      return Array.from({ length: state.pianoGridRows }, (_, row) => app.cell(arrow.x, arrow.y + row).text).join("");
    };
    const initialPen = state.penRefMidi;
    assert.deepEqual(offset(), [21, 28]);
    assert.equal(scrollbar(), "▲││││┃┃┃│││││▼");
    app.wheel(60, 12, "down");
    assert.deepEqual(offset(), [22, 28]);
    assert.equal(scrollbar(), "▲│││││┃┃┃││││▼");

    app.press("ctrl+l");
    assert.deepEqual(offset(), [41, 48]);
    app.wheel(60, 12, "down");
    assert.deepEqual(offset(), [43, 48]);
    app.press("pagedown");
    assert.deepEqual(offset(), [49, 49]);
    const up = app.find("▲");
    assert.ok(up);
    app.click(up.x, up.y);
    assert.deepEqual(offset(), [46, 49]);

    app.resize(120, 15); // Cursor row no longer fits and must remain visible.
    assert.deepEqual(offset(), [47, 49]);
    assert.equal(scrollbar(), "▲┃▼");
    assert.equal(state.penRefMidi, initialPen);
    assert.equal(ctrl.isDirty(), false);
    assert.equal(state.undo.canUndo, false);
  });

  it("deletes a pattern slot, renumbers later patterns and removes every ORDER reference", (t) => {
    const song = createBlankSong();
    song.patterns[4].notes[0].push({ step: 0, pitch: 72, length: 2, velocity: 0.7 });
    song.patterns[5].notes[0].push({ step: 0, pitch: 76, length: 4, velocity: 0.9 });
    song.patterns.push({ ...createEmptyPattern(6, "Outro"), id: "outro" });
    song.order = [0, 4, 5, 4, 2, 6, 5];
    const original = structuredClone(song);
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true, locale: "ko" });
    t.after(() => ctrl.dispose());
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
    app.press("ctrl+p");
    app.press("ctrl+right");
    app.press("ctrl+right");
    ctrl.state.synth.start(); // Keep the surviving P6 occurrence in view while removing P5.
    const p5 = app.find(" P5•");
    assert.ok(p5);
    const openDelete = () => {
      app.input(mouseReport(2, p5) + mouseReport(2, p5, "m"));
      assert.ok(app.find("P5 패턴 관리"));
      app.press("end");
      app.press("enter");
      assert.ok(app.find("P5 패턴을 삭제할까요?"));
    };
    openDelete();
    app.press("enter"); // Cancel is selected by default in the destructive confirmation.
    assert.equal(ctrl.state.dialog, null);
    assert.deepEqual(song, original);
    assert.equal(ctrl.state.undo.canUndo, false);

    openDelete();
    app.press("down");
    app.press("enter");
    assert.equal(song.patterns.length, 6);
    assert.deepEqual(song.patterns[4], { ...original.patterns[5], id: "P5", name: "Pattern 5" });
    assert.deepEqual(song.patterns[5], original.patterns[6]);
    assert.deepEqual(song.order, [0, 4, 2, 5, 4]);
    assert.equal(ctrl.state.activePattern, 4);
    assert.equal(ctrl.state.synth.getPlaybackState().orderIndex, 1);
    assert.equal(ctrl.state.synth.getPlaybackState().patternIndex, 4);
    assert.equal(ctrl.state.synth.getPlaybackState().playing, true);
    const deleted = structuredClone(song);
    ctrl.state.synth.stop();
    app.press("ctrl+z");
    assert.deepEqual(ctrl.state.song, original);
    assert.equal(ctrl.state.undo.canUndo, false);
    app.press("ctrl+y");
    assert.deepEqual(ctrl.state.song, deleted);
  });

  it("can delete an empty slot and keeps one pattern and an ORDER entry", (t) => {
    const song = createBlankSong();
    song.patterns.length = 2;
    song.patterns[1].notes[0].push({ step: 2, pitch: 72, length: 2, velocity: 0.7 });
    song.order = [0, 0];
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
    t.after(() => ctrl.dispose());
    const app = createTestApp({ ...ctrl.options, columns: 60, rows: 28 });
    app.press("ctrl+p");
    ctrl.state.synth.start(); // Deleting the sounding bar must stop its playback.
    const findSlot = () => {
      const label = app.find("PATTERNS:");
      assert.ok(label);
      const first = ctrl.state.hitRegions.find((r) => r.rect.y === label.y && r.rect.columns === 4 && r.rect.x > label.x + 20);
      assert.ok(first);
      return { x: first.rect.x, y: first.rect.y };
    };
    const openMenu = () => {
      const p1 = findSlot();
      app.input(mouseReport(2, p1) + mouseReport(2, p1, "m"));
      assert.ok(app.find("P1 options"));
    };
    openMenu();
    assert.ok(app.find("Delete pattern…"));
    assert.equal(app.find("Clear all notes"), null);
    app.press("down");
    app.press("enter");
    app.press("down");
    app.press("enter");
    assert.equal(song.patterns.length, 1);
    assert.deepEqual(song.order, [0]);
    assert.equal(ctrl.state.activePattern, 0);
    assert.equal(ctrl.state.synth.getPlaybackState().playing, false);
    assert.equal(findNoteAt(song.patterns[0].notes[0], 2, 72)?.length, 2);

    openMenu();
    assert.equal(app.find("Delete pattern…"), null);
    app.press("escape");
    assert.equal(song.patterns.length, 1);
  });
  it("duplicates the previous bar after pen advance and edits the copy independently", (t) => {
    const song = createBlankSong();
    song.patterns[0].notes[1] = [{ step: 3, pitch: 64, length: 4, velocity: 0.55 }];
    song.patterns[0].notes[2] = [{ step: 1, pitch: 48, length: 8, velocity: 0.72 }];
    song.patterns[0].notes[3] = [{ step: 0, pitch: 0, length: 1, velocity: 0.95 }];
    song.patterns[1].name = "Variation";
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
    t.after(() => ctrl.dispose());
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
    app.type("12355123");
    assert.equal(ctrl.state.activePattern, 1);
    assert.deepEqual(song.order, [0]);
    const beforeCopy = structuredClone(song);
    app.input("\x02"); // Ctrl+B as sent by the terminal.
    assert.deepEqual(song.patterns[1].notes, song.patterns[0].notes);
    assert.equal(song.patterns[1].id, beforeCopy.patterns[1].id);
    assert.equal(song.patterns[1].name, "Variation");
    assert.deepEqual(song.order, [0, 1]);
    assert.equal(ctrl.state.activePattern, 1);
    const copied = structuredClone(song);

    const source = pianoCellAt(ctrl, 0, 72);
    const drop = pianoCellAt(ctrl, 0, 74);
    app.input(mouseReport(0, source) + mouseReport(32, drop) + mouseReport(0, drop, "m"));
    assert.equal(song.patterns[1].notes[0][0].pitch, 74);
    assert.deepEqual(song.patterns[0], beforeCopy.patterns[0]);
    app.press("ctrl+b"); // A variation must not be overwritten by a second copy.
    assert.equal(ctrl.state.statusKind, "warn");
    assert.equal(song.patterns[1].notes[0][0].pitch, 74);
    app.press("ctrl+z");
    assert.deepEqual(ctrl.state.song, copied);
    app.press("ctrl+z");
    assert.deepEqual(ctrl.state.song, beforeCopy);
    app.press("ctrl+y");
    assert.deepEqual(ctrl.state.song, copied);
  });

  it("duplicates with the arranger button without adding an existing ORDER reference twice", (t) => {
    const song = createBlankSong();
    song.patterns[1].notes[0] = [{ step: 3, pitch: 72, length: 4, velocity: 0.6 }];
    song.order = [1, 2];
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
    t.after(() => ctrl.dispose());
    const app = createTestApp({ ...ctrl.options, columns: 58, rows: 26 });
    app.type("]]");
    const copy = app.find("[←+]");
    assert.ok(copy);
    app.click(copy.x, copy.y);
    assert.deepEqual(song.patterns[2].notes, song.patterns[1].notes);
    assert.deepEqual(song.order, [1, 2]);
    assert.equal(ctrl.state.activePattern, 2);
  });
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

  it("selects existing notes on click and ignores colliding, out-of-bounds, and canceled drags", async (t) => {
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
    assert.deepEqual(ctrl.state.song.patterns[0].notes[0], original);
    assert.deepEqual(ctrl.state.scoreSelection?.note, original[0]);
    assert.equal(ctrl.state.undo.canUndo, false);
    app.input(mouseReport(2, source) + mouseReport(2, source, "m"));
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

  it("confirms a whole-pattern reset without touching other patterns or ORDER", async (t) => {
    const song = createBlankSong();
    song.order = [0, 1, 0, 1];
    const note = { step: 0, pitch: 72, length: 2, velocity: 0.7 };
    song.patterns[0].notes[0].push(note);
    song.patterns[1].notes = [[note], [note], [note], [{ ...note, pitch: 0, length: 1 }]];
    const original = structuredClone(song);
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true, locale: "ko" });
    t.after(() => ctrl.dispose());
    await ctrl.initChip();
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
    const resetButton = app.find("[↺]");
    const p2 = app.find(" P2•");
    assert.ok(resetButton && p2);
    app.click(resetButton.x, resetButton.y);
    assert.ok(app.find("P1 패턴을 초기화할까요?"));
    app.press("down");
    app.press("escape");
    assert.deepEqual(ctrl.state.song, original);
    assert.equal(ctrl.state.undo.canUndo, false);

    const openP2 = (): void => { app.input(mouseReport(2, p2) + mouseReport(2, p2, "m")); };
    openP2();
    assert.ok(app.find("P2 패턴 관리"));
    app.press("enter"); // Cancel is the default even after highlighting Reset in a previous dialog.
    assert.equal(ctrl.state.dialog, null);
    assert.deepEqual(ctrl.state.song, original);
    openP2();
    app.press("down");
    app.press("enter");
    const expected = structuredClone(original);
    expected.patterns[1].notes = [[], [], [], []];
    assert.equal(ctrl.state.activePattern, 0);
    assert.deepEqual(ctrl.state.song, expected);
    app.press("ctrl+z");
    assert.deepEqual(ctrl.state.song, original);
    assert.equal(ctrl.state.undo.canUndo, false);
    app.press("ctrl+y");
    assert.deepEqual(ctrl.state.song, expected);
  });
});
