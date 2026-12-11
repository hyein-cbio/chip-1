import assert from "node:assert/strict";
import { it } from "node:test";
import { createTestApp } from "tui";
import { createBlankSong } from "../src/model/presets.ts";
import { flattenChannelEvents, flattenChannelNotes } from "../src/model/rhythmPass.ts";
import { createChip1App } from "../src/ui/app.ts";
import { findScoreNote } from "./scoreRibbon.ts";

it("sorts the flattened timeline without reordering notes in the source pattern", () => {
  const song = createBlankSong();
  const early = { step: 2, pitch: 72, length: 1, velocity: 0.8 };
  const late = { ...early, step: 8 };
  song.patterns[0].notes[0] = [late, early];
  song.patterns[1].notes[0] = [early];
  assert.deepEqual(flattenChannelNotes(song, 0).map(note => note.globalStep), [2, 8, 18]);
  assert.deepEqual(song.patterns[0].notes[0], [late, early]);
});

it("aligns note lengths, rests, accidentals, and octave arrows in the two-line score", (t) => {
  const song = createBlankSong();
  song.patterns[0].notes[0] = [
    { step: 0, pitch: 72, length: 2, velocity: 0.8 },
    { step: 4, pitch: 75, length: 3, velocity: 0.8 },
    { step: 8, pitch: 84, length: 4, velocity: 0.8 },
  ];
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  const first = findScoreNote(app, "♪", "1");
  const rest = findScoreNote(app, "♪", "0");
  const duration = app.find("♪.");
  const accidental = app.find("2♯");
  const octave = app.find("↗1");
  const palette = app.find("q:♬¼");
  assert.ok(duration && accidental && octave && palette);
  assert.deepEqual(accidental, { x: duration.x, y: duration.y + 1 });
  assert.equal(rest.y, first.y);
  assert.equal(octave.y, first.y);
  assert.equal(palette.y, first.y + 1);

  app.click(duration.x, duration.y);
  assert.equal(ctrl.state.cursorStep, 4);
  assert.equal(app.cell(duration.x + 1, duration.y).bg, song.channels[0].color);
  assert.equal(app.cell(accidental.x + 1, accidental.y).bg, song.channels[0].color);
  const melodicGridRows = ctrl.state.pianoGridRows;
  app.press("f4");
  assert.equal(ctrl.state.pianoGridRows, melodicGridRows + 1); // No extra pitch row on drums.
});

it("starts the rhythm pass at a clicked note and resumes it with Esc after a selection", (t) => {
  const song = createBlankSong();
  const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => ctrl.dispose());
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });
  app.type("12345");
  const before = structuredClone(song);
  const third = findScoreNote(app, "♪", "3");
  app.click(third.x, third.y - 1); // Clicking the duration row selects the same note.
  assert.deepEqual(song, before);
  assert.equal(ctrl.state.cursorStep, 4);
  app.type("b");
  assert.equal(ctrl.state.inputMode, "rhythm");
  assert.equal(ctrl.state.rhythmNoteIndex, 2);
  app.type("q");
  const positions = () => flattenChannelNotes(song, 0).map(({ globalStep, length }) => [globalStep, length]);
  assert.deepEqual(positions(), [[0, 2], [2, 2], [4, 1], [5, 2], [7, 2]]);

  const second = findScoreNote(app, "♪", "2");
  app.click(second.x, second.y);
  assert.equal(ctrl.state.rhythmNoteIndex, 1);
  app.type("s"); // The note is selected; resizing into the next note is rejected.
  assert.equal(ctrl.state.statusKind, "warn");
  assert.deepEqual(positions(), [[0, 2], [2, 2], [4, 1], [5, 2], [7, 2]]);
  app.press("escape"); // Resume the explicit rhythm pass at the same note.
  assert.equal(ctrl.state.inputMode, "rhythm");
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
  const last = findScoreNote(app, "♪", "5");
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
