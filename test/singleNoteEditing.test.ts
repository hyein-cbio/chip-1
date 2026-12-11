import assert from "node:assert/strict";
import { it } from "node:test";
import { createTestApp } from "tui";
import { createBlankSong } from "../src/model/presets.ts";
import { parseTriplet, setTriplets } from "../src/model/triplets.ts";
import { createChip1App } from "../src/ui/app.ts";
import { findScoreNote } from "./scoreRibbon.ts";

it("edits pitch and length on one score note without moving the cursor or changing the next-note defaults", (t) => {
  const song = createBlankSong();
  song.patterns[0].notes[0] = [
    { step: 2, pitch: 72, length: 2, velocity: 0.64 },
    { step: 9, pitch: 79, length: 2, velocity: 0.8 },
  ];
  song.patterns[0].notes[1] = [{ step: 3, pitch: 60, length: 4, velocity: 0.75 }];
  song.order = [0, 0];
  const original = structuredClone(song);
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  const pos = findScoreNote(app, "♪", "1");
  app.click(pos.x, pos.y - 1); // The length and pitch rows select the same note.
  assert.deepEqual(song, original);
  assert.equal(ctrl.state.undo.canUndo, false);

  const note = song.patterns[0].notes[0][0];
  app.type("3");
  assert.equal(note.pitch, 76);
  app.type("!"); // Terminal Shift+1.
  assert.equal(note.pitch, 73);
  app.type("£"); // macOS Option+3.
  assert.equal(note.pitch, 75);
  app.press("alt+4");
  assert.equal(note.pitch, 76);
  app.type("qS");
  assert.equal(note.length, 6);
  app.type("å"); // macOS Option+a, dotted eighth.
  assert.equal(note.length, 3);

  const expected = structuredClone(original);
  Object.assign(expected.patterns[0].notes[0][0], { pitch: 76, length: 3 });
  assert.deepEqual(song, expected);
  assert.equal(ctrl.state.defaultNoteLen, 2);
  assert.equal(ctrl.state.cursorStep, 2);
  assert.equal(ctrl.state.inputMode, "pen");
  assert.equal(ctrl.state.scoreSelection?.note, note);

  app.press("ctrl+z");
  assert.equal(ctrl.state.song.patterns[0].notes[0][0].length, 6);
  app.press("ctrl+y");
  assert.deepEqual(ctrl.state.song, expected);
});

it("selects a note from its piano-roll body and turns only that note into a rest with 0", (t) => {
  const song = createBlankSong();
  const first = { step: 2, pitch: 72, length: 3, velocity: 0.65 };
  const next = { step: 6, pitch: 76, length: 3, velocity: 0.71 };
  song.patterns[0].notes[0] = [first, next];
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  app.type("v");
  const cell = ctrl.state.hitRegions.find((region) => region.pianoCell?.step === 3 && region.pianoCell.pitch === 72);
  assert.ok(cell);
  app.click(cell.rect.x, cell.rect.y);
  assert.equal(ctrl.state.cursorStep, 2);
  assert.equal(ctrl.state.scoreSelection?.note, first);
  app.type("2");
  assert.equal(first.pitch, 74);
  assert.equal(ctrl.state.activeChannel, 0); // Not the usual Grid channel shortcut.
  const beforeRest = structuredClone(song);
  app.type("0");
  assert.deepEqual(song.patterns[0].notes[0], [next]);
  assert.equal(ctrl.state.cursorStep, 2);
  assert.equal(ctrl.state.scoreSelection, null);
  app.press("ctrl+z");
  assert.deepEqual(ctrl.state.song, beforeRest);
});

it("rejects boundary spills in Rhythm mode without moving notes, changing ORDER or consuming Undo", (t) => {
  const song = createBlankSong();
  const first = { step: 14, pitch: 72, length: 2, velocity: 0.8 };
  song.patterns[0].notes[0] = [first];
  song.patterns[1].notes[0] = [{ step: 0, pitch: 74, length: 2, velocity: 0.72 }];
  const original = structuredClone(song);
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true, locale: "ko" });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  app.type("b");
  const pos = findScoreNote(app, "♪", "1");
  app.click(pos.x, pos.y);
  const playMode = ctrl.state.playMode;
  app.type("sFF");
  assert.match(ctrl.state.statusText, /패턴 끝/);
  const whole = app.find("f:◉4");
  assert.ok(whole);
  app.click(whole.x, whole.y);
  assert.deepEqual(song, original);
  assert.equal(ctrl.state.undo.canUndo, false);
  assert.equal(ctrl.state.activePattern, 0);
  assert.equal(ctrl.state.cursorStep, 14);
  assert.equal(ctrl.state.playMode, playMode);
  assert.equal(ctrl.state.scoreSelection?.note, first);

  app.type("q");
  const expected = structuredClone(original);
  expected.patterns[0].notes[0][0].length = 1;
  assert.deepEqual(song, expected);
  app.type("a"); // Ending exactly at the boundary is allowed.
  assert.deepEqual(song, original);
  app.press("ctrl+z");
  assert.deepEqual(ctrl.state.song, expected);
  assert.equal(ctrl.state.scoreSelection?.note.length, 1);
  app.type("s"); // Still a local edit after Undo, not a rhythm stamp that pushes P2.
  assert.deepEqual(ctrl.state.song, expected);
  assert.equal(ctrl.state.undo.canRedo, true);
  app.press("ctrl+y");
  assert.deepEqual(ctrl.state.song, original);
  assert.equal(ctrl.state.scoreSelection?.note.length, 2);
});

it("rejects overlap with a triplet but can click the dotted duration that fits before it", (t) => {
  const song = createBlankSong();
  song.patterns[0].notes[0] = [{ step: 2, pitch: 72, length: 2, velocity: 0.8 }];
  setTriplets(song.patterns[0], 0, [parseTriplet("s{2 0 3}", 5, (degree) => 70 + 2 * degree)]);
  const expected = structuredClone(song);
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  const pos = findScoreNote(app, "♪", "1");
  app.click(pos.x, pos.y);
  app.type("s");
  assert.match(ctrl.state.statusText, /overlaps.*triplet/);
  assert.deepEqual(song, expected);
  assert.equal(ctrl.state.undo.canUndo, false);

  const half = app.find("a:♪½");
  assert.ok(half);
  app.input(`\x1b[<2;${half.x + 1};${half.y + 1}M\x1b[<2;${half.x + 1};${half.y + 1}m`);
  expected.patterns[0].notes[0][0].length = 3;
  assert.deepEqual(song, expected);
});
