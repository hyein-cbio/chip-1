import assert from "node:assert/strict";
import { it } from "node:test";
import { createTestApp } from "tui";
import { createBlankSong } from "../src/model/presets.ts";
import { createChip1App } from "../src/ui/app.ts";
import { COLORS } from "../src/ui/theme.ts";

it("toggles Pitch Only with the localized score-ribbon button", (t) => {
  const song = createBlankSong();
  song.patterns[0].notes[0] = [{ step: 2, pitch: 72, length: 3, velocity: 0.7 }];
  const original = structuredClone(song);
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true, locale: "ko" });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 60, rows: 26 });
  const button = app.find("[음정만 변경]");
  assert.ok(button);
  assert.ok(app.find("q:♬¼"));
  app.click(button.x, button.y);
  assert.equal(ctrl.state.inputMode, "repitch");
  assert.equal(ctrl.state.cursorStep, 2);
  assert.deepEqual(app.find("[음정만 변경]"), button);
  assert.equal(app.cell(button.x, button.y).bg, COLORS.accentPink);
  app.click(button.x, button.y);
  assert.equal(ctrl.state.inputMode, "pen");
  assert.deepEqual(song, original);
  assert.equal(ctrl.state.undo.canUndo, false);
});

it("replaces pitches in a copied pattern while keeping its rhythm, velocity and other parts", (t) => {
  const song = createBlankSong();
  song.patterns[0].notes[0] = [
    { step: 1, pitch: 72, length: 3, velocity: 0.61 },
    { step: 6, pitch: 72, length: 1, velocity: 0.84 },
    { step: 11, pitch: 72, length: 4, velocity: 0.72 },
  ];
  song.patterns[0].notes[1] = [{ step: 0, pitch: 64, length: 8, velocity: 0.68 }];
  song.patterns[0].notes[3] = [{ step: 4, pitch: 0, length: 1, velocity: 0.97 }];
  song.patterns[2].notes[0] = [{ step: 0, pitch: 74, length: 2, velocity: 0.8 }];
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true, locale: "ko" });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  app.type("]");
  song.patterns[1].notes = structuredClone(song.patterns[0].notes);
  song.order.push(1);
  const copied = structuredClone(song);
  app.input("\x15"); // Ctrl+U as sent by the terminal.
  assert.equal(ctrl.state.inputMode, "repitch");
  assert.ok(app.find("↻ 음정만 변경"));
  assert.equal(ctrl.state.cursorStep, 1);

  app.type("3");
  assert.equal(ctrl.state.cursorStep, 6);
  const afterFirst = structuredClone(song);
  app.type("0aqst");
  app.press("enter");
  app.press("delete");
  const existing = ctrl.state.hitRegions.find((r) => r.pianoCell?.step === 6 && r.pianoCell.pitch === 72);
  assert.ok(existing);
  app.click(existing.rect.x, existing.rect.y); // Select without toggling the note.
  assert.deepEqual(song, afterFirst);
  assert.equal(ctrl.state.defaultNoteLen, 2);

  app.type("57");
  const expected = structuredClone(copied);
  [76, 79, 83].forEach((pitch, i) => { expected.patterns[1].notes[0][i].pitch = pitch; });
  assert.equal(ctrl.state.activePattern, 1);
  assert.equal(ctrl.state.cursorStep, 11);
  assert.deepEqual(song, expected);

  app.type("123"); // Repeated digits at the end must not touch P3 or edit the last note again.
  assert.deepEqual(song, expected);
  app.press("ctrl+z");
  const undone = structuredClone(expected);
  undone.patterns[1].notes[0][2].pitch = 72;
  assert.deepEqual(ctrl.state.song, undone);
  assert.equal(ctrl.state.inputMode, "repitch");
  assert.equal(ctrl.state.cursorStep, 11);
  assert.equal(ctrl.state.repitch?.index, 2);
  app.press("ctrl+y");
  assert.deepEqual(ctrl.state.song, expected);
  assert.equal(ctrl.state.repitch?.index, 3);
  app.press("escape");
  assert.equal(ctrl.state.inputMode, "pen");
});

it("can start at a selected score note and use accidentals and direction keys", (t) => {
  const song = createBlankSong();
  song.patterns[0].notes[0] = [
    { step: 0, pitch: 72, length: 2, velocity: 0.7 },
    { step: 4, pitch: 76, length: 2, velocity: 0.7 },
    { step: 8, pitch: 79, length: 3, velocity: 0.7 },
  ];
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  const second = app.find("♪3");
  assert.ok(second);
  app.click(second.x, second.y);
  app.press("ctrl+u");
  assert.equal(ctrl.state.cursorStep, 4);
  app.type("!"); // Shift+1: raised first degree.
  app.press("up");
  app.type("1"); // Higher first degree than the newly edited C#5.
  assert.deepEqual(song.patterns[0].notes[0].map((note) => note.pitch), [72, 73, 84]);
  app.press("backspace");
  assert.equal(ctrl.state.cursorStep, 8);
  assert.equal(song.patterns[0].notes[0].length, 3);
  app.press("ctrl+u");
  assert.equal(ctrl.state.inputMode, "pen");
});

it("does not start on an empty part or drums and ends the pass on a pattern switch", (t) => {
  const song = createBlankSong();
  song.patterns[1].notes[0] = [{ step: 0, pitch: 72, length: 2, velocity: 0.7 }];
  const original = structuredClone(song);
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  app.press("ctrl+u");
  assert.equal(ctrl.state.inputMode, "pen");
  assert.match(ctrl.state.statusText, /P1.*no notes/);
  app.type("]");
  app.press("f4");
  app.press("ctrl+u");
  assert.equal(ctrl.state.inputMode, "pen");
  assert.match(ctrl.state.statusText, /not drums/);
  app.press("f1");
  app.press("ctrl+u");
  assert.equal(ctrl.state.inputMode, "repitch");
  app.type("[");
  assert.equal(ctrl.state.inputMode, "pen");
  assert.equal(ctrl.state.repitch, null);
  assert.deepEqual(song, original);
  assert.equal(ctrl.state.undo.canUndo, false);
});
