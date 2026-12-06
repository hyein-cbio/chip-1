import assert from "node:assert/strict";
import { it } from "node:test";
import { createTestApp } from "tui";
import { createBlankSong } from "../src/model/presets.ts";
import { flattenChannelEvents, flattenChannelNotes } from "../src/model/rhythmPass.ts";
import { createChip1App } from "../src/ui/app.ts";

it("starts rhythm editing at a clicked score note and can retarget it without leaving rhythm mode", (t) => {
  const song = createBlankSong();
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  app.type("12345");
  const before = structuredClone(song);
  const third = app.find("♪3");
  assert.ok(third);
  app.click(third.x, third.y);
  assert.deepEqual(song, before);
  assert.equal(ctrl.state.cursorStep, 4);
  app.type("b");
  assert.equal(ctrl.state.inputMode, "rhythm");
  assert.equal(ctrl.state.rhythmNoteIndex, 2);
  app.type("q");
  const positions = () => flattenChannelNotes(song, 0).map(({ globalStep, length }) => [globalStep, length]);
  assert.deepEqual(positions(), [[0, 2], [2, 2], [4, 1], [5, 2], [7, 2]]);

  const second = app.find("♪2");
  assert.ok(second);
  app.click(second.x, second.y);
  assert.equal(ctrl.state.rhythmNoteIndex, 1);
  app.type("s");
  assert.deepEqual(positions(), [[0, 2], [2, 4], [6, 1], [7, 2], [9, 2]]);
  app.type("bb"); // With no new click, entering Rhythm mode starts at the beginning of P1.
  assert.equal(ctrl.state.rhythmNoteIndex, 0);
  assert.equal(ctrl.state.cursorStep, 0);
});

it("uses the clicked note in a later pattern rather than starting in P1", (t) => {
  const song = createBlankSong();
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  app.type("1234512345");
  assert.equal(ctrl.state.activePattern, 1);
  const before = structuredClone(song.patterns[0]);
  const last = app.find("♪5");
  assert.ok(last);
  app.click(last.x, last.y);
  app.type("b");
  assert.equal(ctrl.state.rhythmNoteIndex, 9);
  assert.equal(ctrl.state.activePattern, 1);
  app.type("q");
  assert.deepEqual(song.patterns[0], before);
  assert.deepEqual(song.patterns[1].notes[0].map(({ step, length }) => [step, length]), [[0, 2], [2, 1]]);
});

it("starts at the first beat of P2 by default instead of rewinding to P1", (t) => {
  const song = createBlankSong();
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  app.type("1234512345");
  const p1 = structuredClone(song.patterns[0]);
  assert.equal(ctrl.state.activePattern, 1);
  assert.equal(ctrl.state.cursorStep, 4);

  app.type("b");
  assert.equal(ctrl.state.inputMode, "rhythm");
  assert.equal(ctrl.state.activePattern, 1);
  assert.equal(ctrl.state.cursorStep, 0);
  app.type("q");
  assert.deepEqual(song.patterns[0], p1);
  assert.deepEqual(song.patterns[1].notes[0].map(({ step, length }) => [step, length]), [[0, 1], [1, 2]]);
  app.press("home");
  assert.equal(ctrl.state.activePattern, 0);
  assert.equal(ctrl.state.cursorStep, 0);
});

it("starts inside a rest spanning the P2 barline without changing the P1 portion", (t) => {
  const song = createBlankSong();
  song.patterns[0].notes[0].push({ step: 0, pitch: 72, length: 12, velocity: 0.7 });
  song.patterns[1].notes[0].push({ step: 4, pitch: 74, length: 2, velocity: 0.7 });
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  app.type("]b");
  assert.equal(ctrl.state.inputMode, "rhythm");
  assert.equal(ctrl.state.activePattern, 1);
  assert.equal(ctrl.state.cursorStep, 0);
  app.type("q");
  assert.deepEqual(flattenChannelEvents(song, 0).map(({ kind, globalStep, length }) => [kind, globalStep, length]),
    [["note", 0, 12], ["rest", 12, 5], ["note", 17, 2]]);
  assert.equal(ctrl.state.activePattern, 1);
  assert.equal(ctrl.state.cursorStep, 1);
});

it("stays in an empty trailing pattern instead of editing a previous bar", (t) => {
  const song = createBlankSong();
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true, locale: "ko" });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  app.type("12345123");
  assert.equal(ctrl.state.activePattern, 1);
  const before = structuredClone(song);
  app.type("b");
  assert.equal(ctrl.state.activePattern, 1);
  assert.equal(ctrl.state.inputMode, "pen");
  assert.match(ctrl.state.statusText, /P2.*편집할 음이나 쉼표가 없습니다/);
  assert.deepEqual(song, before);
});

it("pulls later pitches across a bar boundary when shorter durations are entered repeatedly", (t) => {
  const song = createBlankSong();
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  app.type("1234512345[b");
  const original = flattenChannelNotes(song, 0);
  assert.equal(song.patterns[1].notes[0].length, 2);

  const quarterBeat = app.find("q:♬¼");
  assert.ok(quarterBeat);
  app.click(quarterBeat.x, quarterBeat.y);
  assert.deepEqual(flattenChannelNotes(song, 0).map((n) => n.globalStep), [0, 1, 3, 5, 7, 9, 11, 13, 15, 17]);
  assert.equal(ctrl.state.cursorStep, 1);
  assert.equal(song.patterns[1].notes[0].length, 1);

  for (let i = 1; i < original.length; i++) {
    if (i % 2 === 0) app.click(quarterBeat.x, quarterBeat.y);
    else app.type("q");
  }
  assert.deepEqual(flattenChannelNotes(song, 0), original.map((n, i) => ({ ...n, globalStep: i, length: 1 })));
  assert.equal(flattenChannelEvents(song, 0).every((event) => event.kind === "note"), true);
  assert.equal(song.patterns[1].notes[0].length, 0);
});

it("applies a dotted duration from a right-click and pushes the next note later", (t) => {
  const song = createBlankSong();
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  app.type("12b");
  const halfBeat = app.find("a:♪½");
  assert.ok(halfBeat);
  const { x, y } = halfBeat;
  app.input(`\x1b[<2;${x + 1};${y + 1}M\x1b[<2;${x + 1};${y + 1}m`);
  assert.deepEqual(flattenChannelNotes(song, 0).map(({ globalStep, length }) => [globalStep, length]), [[0, 3], [3, 2]]);
  assert.equal(ctrl.state.cursorStep, 3);
  app.press("ctrl+z");
  assert.deepEqual(flattenChannelNotes(ctrl.state.song, 0).map(({ globalStep, length }) => [globalStep, length]), [[0, 2], [2, 2]]);
});

it("keeps explicit rests and continues rhythm entry on the note after inserting a rest", (t) => {
  const song = createBlankSong();
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  const events = (): [string, number, number][] => flattenChannelEvents(song, 0).map(
    ({ kind, globalStep, length }) => [kind, globalStep, length],
  );

  app.type("1023bq"); // First note shortened; the authored rest still starts just after it.
  assert.deepEqual(events(), [["note", 0, 1], ["rest", 1, 2], ["note", 3, 2], ["note", 5, 2]]);
  app.type("s"); // Set the authored rest to one beat and advance to the second note.
  app.type("q"); // Set the second note to one step, then insert that length before the third note.
  app.type("0");
  assert.equal(ctrl.state.cursorStep, 7);
  assert.equal(flattenChannelEvents(song, 0)[ctrl.state.rhythmNoteIndex].kind, "note");
  app.type("s");
  assert.deepEqual(events(), [["note", 0, 1], ["rest", 1, 4], ["note", 5, 1], ["rest", 6, 1], ["note", 7, 4]]);
});
