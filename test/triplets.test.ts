import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { createTestApp } from "tui";
import type { HardwareChipDriver } from "../src/audio/chipDriver.ts";
import { ChipSynth, SAMPLE_RATE } from "../src/audio/synth.ts";
import { gridFrame, scheduleTriplets } from "../src/audio/timing.ts";
import { exportSongToWavWithChip, renderSongToPcm } from "../src/audio/wav.ts";
import { buildQuantizedScore } from "../src/export/scoreModel.ts";
import { EditorSession } from "../src/mcp/editor.ts";
import { EditError, parseTool } from "../src/mcp/tools.ts";
import { buildScoreTokens, parseMmlToNotes } from "../src/model/notation.ts";
import { createBlankSong } from "../src/model/presets.ts";
import { loadSongFromFile, saveSongToFile } from "../src/model/project.ts";
import { flattenChannelEvents, stampRhythmOnEvent } from "../src/model/rhythmPass.ts";
import { normalizeSong, SongFormatError } from "../src/model/songSchema.ts";
import { parseTriplet, setTriplets, tripletsIn, validateTripletOverlaps } from "../src/model/triplets.ts";
import { createEmptyPattern, type Song, type TripletGroup, type TripletSlot } from "../src/model/types.ts";
import { createChip1App } from "../src/ui/app.ts";

function blank(): Song {
  const song = createBlankSong();
  song.patterns = [createEmptyPattern(0)];
  song.order = [0];
  song.chip = "dsp";
  return song;
}

const pitches = [60, 62, 64, 65, 67, 69, 71];
const group = (notation = "s{1 2 3}", step = 0) => parseTriplet(notation, step, degree => pitches[degree - 1]);
const note = (step: number, length = 2, pitch = 60) => ({ step, length, pitch, velocity: 0.88 });
const install = (song: Song, notation: string, step = 0) => setTriplets(song.patterns[0], 0, [group(notation, step)]);
const file = (song: Song) => ({ ...song, version: 2 });

it("interprets group endpoints, spaces, rests, ties, and repeated attacks without rounding score positions", () => {
  const song = blank();
  song.patterns[0].notes[0] = [note(4)];
  for (const [notation, frames, ends] of [
    ["s{ 1 2 3 }", [0, 7350, 14700], [7350, 14700, 22050]],
    ["s{1 0 3}", [0, 14700], [7350, 22050]],
    ["s{1 & 1 3}", [0, 14700], [14700, 22050]],
    ["s{1&1&1}", [0], [22050]],
    ["s{111}", [0, 7350, 14700], [7350, 14700, 22050]],
  ] as const) {
    install(song, notation);
    const attacks = scheduleTriplets(song.patterns[0], 0, 120, 0, SAMPLE_RATE);
    assert.deepEqual(attacks.map(x => x.frame), frames);
    assert.deepEqual(attacks.map(x => x.endFrame), ends);
    assert.equal(flattenChannelEvents(song, 0)[1].globalStep, 4);
  }
  const tokens = buildScoreTokens(song.patterns[0].notes[0], 0, 16, 0, "major", tripletsIn(song.patterns[0], 0));
  assert.deepEqual(tokens.slice(0, 4).map(token => token.step), [0, 4 / 3, 8 / 3, 4]);
});

it("preserves the existing A A a tresillo, and reflows notes and rests after a four-step triplet stamp", () => {
  const legacy = blank();
  legacy.patterns[0].notes[0] = [note(0), note(2), note(4)];
  [3, 3, 2].forEach((length, index) => stampRhythmOnEvent(legacy, 0, index, length));
  assert.deepEqual(legacy.patterns[0].notes[0].map(({ step, length }) => [step, length]), [[0, 3], [3, 3], [6, 2]]);

  const song = blank();
  song.patterns[0].notes[0] = [note(0), note(4, 2, 64), note(6, 1), note(10, 3)];
  stampRhythmOnEvent(song, 0, 0, 4, undefined, true);
  const [triplet] = tripletsIn(song.patterns[0], 0);
  assert.deepEqual(triplet.slots, group("s{103}").slots);
  assert.deepEqual(flattenChannelEvents(song, 0).map(({ kind, globalStep, length }) => [kind, globalStep, length]),
    [["triplet", 0, 4], ["note", 4, 1], ["rest", 5, 3], ["note", 8, 3]]);
  stampRhythmOnEvent(song, 0, 0, 8);
  assert.equal(tripletsIn(song.patterns[0], 0)[0].spanSteps, 8);
  assert.equal(song.patterns[0].notes[0][0].step, 8);
});

it("rejects malformed triplets with a location and actual slot count", () => {
  for (const [text, error] of [["s{1 2}", /step 5: expected 3 slots, got 2/], ["s{1 2 3 4}", /got 4/],
    ["s{1&0 3}", /slot 2: cannot tie to a rest/], ["s{0&1 3}", /slot 2: tie requires/], ["s{1&2 3}", /slot 2: tie requires/],
    ["S{123}", /expected q\/a\/s\/d\/f/], ["s{1 {23}}", /expected q\/a\/s\/d\/f/]] as const) {
    assert.throws(() => group(text, 4), error);
  }
  const song = blank();
  song.patterns[0].notes[0] = [note(0), note(2)];
  const before = structuredClone(song);
  assert.throws(() => stampRhythmOnEvent(song, 0, 0, 4, undefined, true), /Pattern 1, step 1: expected 3 slots, got 2/);
  assert.deepEqual(song, before);
});

it("saves legacy files as v1 and structured triplets as v2; rejects invalid stored slots", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chip1-triplets-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const song = blank();
  song.patterns[0].notes[0] = [note(12)];
  const legacy = saveSongToFile(song, dir);
  assert.equal(loadSongFromFile(legacy.filePath).version, 1);
  assert.deepEqual(loadSongFromFile(legacy.filePath).patterns, song.patterns);
  install(song, "s{1 0 3}");
  setTriplets(song.patterns[0], 0, [...tripletsIn(song.patterns[0], 0), group("s{1&1 3}", 4)]);
  const saved = saveSongToFile(song, dir, legacy);
  const reopened = loadSongFromFile(saved.filePath);
  assert.equal(reopened.version, 2);
  assert.deepEqual(reopened.patterns, song.patterns);
  assert.throws(() => normalizeSong(song), /require version 2/);
  const malformed = structuredClone(file(song));
  malformed.patterns[0].triplets![0][0].slots[0] = { type: "note", pitch: 128, velocity: 1 };
  assert.throws(() => normalizeSong(malformed), (error: unknown) => error instanceof SongFormatError && /slot 1.*MIDI/.test(error.message));
});

it("validates bar lines, overlap including loop wrap, and rejects incompatible rhythm reflow atomically", () => {
  const song = blank();
  install(song, "s{1 2 3}", 12);
  const fitted = validateTripletOverlaps(song);
  assert.equal(fitted, undefined);
  assert.throws(() => group("s{123}", 13), /fit inside the bar/);
  song.patterns[0].notes[0] = [note(11, 2)];
  assert.throws(() => validateTripletOverlaps(song), /step 13: triplet overlaps a note/);
  song.patterns.push(createEmptyPattern(1));
  song.order = [0, 1];
  song.patterns[0].notes[0] = [];
  install(song, "s{123}");
  song.patterns[1].notes[0] = [note(15, 2)];
  assert.throws(() => validateTripletOverlaps(song), /Bar 1.*overlaps a note/);

  const reflow = blank();
  install(reflow, "s{123}", 12);
  reflow.patterns[0].notes[0] = [note(0, 10)];
  const before = structuredClone(reflow);
  assert.throws(() => stampRhythmOnEvent(reflow, 0, 0, 11), /step 14.*fit inside the bar/);
  assert.deepEqual(reflow, before);
});

it("keeps three equal intervals with tempo and sample rate changes, and interpolates swung endpoints", () => {
  const song = blank();
  install(song, "s{123}");
  const pattern = song.patterns[0];
  assert.deepEqual(scheduleTriplets(pattern, 0, 120, 0, 48000).map(a => a.frame), [0, 8000, 16000]);
  for (const sampleRate of [44100, 48000]) {
    const bpm = 137;
    const attacks = scheduleTriplets(pattern, 16 * 97, bpm, 0.2, sampleRate);
    const start = gridFrame(16 * 97, bpm, 0.2, sampleRate);
    const interval = sampleRate * 60 / bpm / 3;
    assert.deepEqual(attacks.map(a => a.frame), [0, 1, 2].map(i => Math.round(start + i * interval)));
    assert.equal(attacks.at(-1)?.endFrame, Math.round(start + 3 * interval));
  }
  install(song, "q{123}", 1);
  const hits = scheduleTriplets(pattern, 0, 120, 0.2, 48000);
  assert.deepEqual(hits.map(a => a.frame), [7200, 8800, 10400]);
  assert.equal(hits[2].endFrame, 12000);
});

function recordingDriver() {
  let frame = 0;
  const onsets: [number, number][] = [];
  const releases: number[] = [];
  const driver: HardwareChipDriver = { id: "nes", noteOn: (_channel, pitch) => onsets.push([frame, pitch]),
    noteOff: () => releases.push(frame), setPitch: () => {}, triggerDrum: () => false, allNotesOff: () => {},
    renderStereo: (left, right, frames) => { left.fill(0); right.fill(0); frame += frames; }, describePatch: () => "test", dispose: () => {} };
  return { driver, onsets, releases };
}

it("uses exact frame boundaries in live hardware scheduling through loop, pause/resume and bar seek", () => {
  const song = blank();
  song.bpm = 120;
  song.order = [0, 0];
  install(song, "s{1&1 3}", 12);
  const synth = new ChipSynth(song);
  const { driver, onsets, releases } = recordingDriver();
  synth.installChipDriver(driver);
  synth.setPlayMode("song");
  synth.start(true);
  const render = (frames: number) => synth.renderBlock(new Int16Array(frames * 2), frames);
  const bar = 88200;
  render(75000); // Inside the tie. A resume must not recreate its attack.
  synth.stop();
  synth.start();
  render(2 * bar - 75000);
  assert.deepEqual(onsets, [[66150, 60], [80850, 64], [bar + 66150, 60], [bar + 80850, 64]]);
  assert.ok(releases.includes(bar + 80850));
  render(75100); // Next loop, inside the first occurrence's tie.
  assert.equal(onsets.at(-1)?.[0], 2 * bar + 66150);
  synth.seekOrderIndex(1);
  render(66151);
  assert.deepEqual(onsets.at(-1), [2 * bar + 75100 + 66150, 60]);
  synth.dispose();
});

it("round-trips the two-pass UI and addresses slots individually in the score strip and roll", t => {
  const song = blank();
  const controller = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => controller.dispose());
  const app = createTestApp({ ...controller.options, columns: 125, rows: 29 });
  app.type("1034b{s");
  const pattern = song.patterns[0];
  assert.deepEqual(tripletsIn(pattern, 0)[0].slots.map(slot => slot.type), ["note", "rest", "note"]);
  assert.equal(pattern.notes[0][0].step, 4);
  const close = app.find("}");
  assert.ok(close);
  app.click(close.x, close.y);
  assert.equal(controller.state.tripletSelection?.index, 2);
  app.type("5");
  const changed = () => tripletsIn(pattern, 0)[0];
  const third = changed().slots[2];
  assert.equal(third.type === "note" && third.pitch % 12, 7);
  app.press("left");
  assert.equal(controller.state.tripletSelection?.index, 1);
  app.type("1&");
  const second = changed().slots[1];
  assert.equal(second.type === "note" && second.tie, true);
  const rulers = controller.state.hitRegions.filter(region => region.rect.rows === 1 &&
    app.cell(region.rect.x, region.rect.y).text === "3" && region.rect.columns >= 4);
  const ruler = rulers.find(region => app.cell(region.rect.x - 1, region.rect.y).text === "─");
  assert.ok(ruler, "triplet ruler slot 3 is visible");
  app.click(ruler.rect.x, ruler.rect.y);
  assert.equal(controller.state.tripletSelection?.index, 2);
  app.input("\x0d" /* Return cannot place an ordinary note on the group. */);
  assert.equal(pattern.notes[0].length, 1);
  controller.state.openMmlDialog?.();
  assert.match(controller.state.statusText, /MML cannot represent triplets/);
  assert.throws(() => buildQuantizedScore(song), /Web Score does not yet support triplets/);
  assert.throws(() => parseMmlToNotes("o4 s{1 0 3}", 0), /does not support triplet notation/);
});

it("auditions and approves occurrence-scoped MCP slot edits and undoes them; rejects stale and removed refs atomically", async t => {
  const song = blank();
  song.bpm = 139;
  song.order = [0, 0, 0, 0];
  const controller = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => controller.dispose());
  const app = createTestApp({ ...controller.options, columns: 104, rows: 26 });
  let heard: Int16Array | undefined;
  const session = new EditorSession({ ...controller.mcp, canAudition: () => true, audition: pcm => { heard = pcm; return true; } });
  const run = (name: string, input: object = {}) => session.run(parseTool(name, input), new AbortController().signal);
  const context = () => run("get_song_context") as Promise<{ songId: string; revision: number }>;
  let { songId, revision } = await context();
  const stage = (...operations: object[]) => run("preview_edit", { songId, revision, operations }) as Promise<{ previewId: string }>;
  const read = (bar: number) => run("get_notes", { songId, revision, fromBar: bar, toBar: bar, track: "lead" }) as
    Promise<{ triplets: (Omit<TripletGroup, "slots"> & { groupRef: string; slots: (TripletSlot & { slotRef: string })[] })[] }>;
  const approve = async (previewId: string) => {
    await run("play_preview", { previewId, version: "proposed" });
    const commit = run("commit_edit", { previewId });
    const button = app.find("Apply without saving");
    assert.ok(button);
    app.click(button.x, button.y);
    const result = await commit as { editId: string; revision: number };
    revision = result.revision;
    return result;
  };
  const position = { bar: 4, beat: 2, track: "lead" };
  await approve((await stage({ type: "put_triplet", position, notation: "s{1 0 3}", repeat: "all_repeats" })).previewId);
  const shared = structuredClone(controller.state.song);
  const [first] = (await read(4)).triplets;
  const pitchOnly = { type: "edit_triplet_slot", slotRef: first.slots[2].slotRef, set: { type: "note", pitchMidi: 67 } };
  const preview = await stage(pitchOnly);
  const details = await run("get_preview_details", { previewId: preview.previewId }) as { changes: { bar: number; slots: { slot: number }[] }[] };
  assert.deepEqual(details.changes.map(change => [change.bar, change.slots.map(s => s.slot)]), [[4, [3]]]);
  assert.deepEqual(controller.state.song, shared);
  const result = await approve(preview.previewId);
  const edited = (await read(4)).triplets[0];
  assert.deepEqual(edited.slots.map(slot => slot.type === "note" ? slot.pitch : 0), [60, 0, 67]);
  assert.equal(controller.state.song.order.slice(0, 3).every(index => index === 0), true);
  const expected = renderSongToPcm(controller.state.song).subarray(2 * Math.round(gridFrame(48, 139, 0, SAMPLE_RATE)));
  assert.deepEqual(heard, expected); // Audition uses the original frame origin when starting in a later bar.
  const stale = (error: unknown) => error instanceof EditError && error.code === "REVISION_CONFLICT";
  await assert.rejects(stage(pitchOnly), stale);
  const undo = run("undo_edit", { songId, revision, editId: result.editId });
  const undoButton = app.find("Undo without saving");
  assert.ok(undoButton);
  app.click(undoButton.x, undoButton.y);
  revision = (await undo as { revision: number }).revision;
  assert.deepEqual(controller.state.song, shared);
  const [restored] = (await read(4)).triplets;
  await assert.rejects(stage({ type: "remove_triplet", groupRef: restored.groupRef },
      { ...pitchOnly, slotRef: restored.slots[2].slotRef }), (err: unknown) => err instanceof EditError && err.code === "TRIPLET_REMOVED_IN_BATCH");
  assert.deepEqual(controller.state.song, shared);
  await approve((await stage({ type: "edit_triplet_slot", slotRef: restored.slots[1].slotRef,
    set: { type: "note", pitchMidi: 60, tie: true } })).previewId);
  const updated = controller.state.song.patterns[controller.state.song.order[3]];
  assert.equal(scheduleTriplets(updated, 0, 139, 0, SAMPLE_RATE).length, 2);
  const [tied] = (await read(4)).triplets;
  const change = (breakTies: boolean) => stage({ type: "edit_triplet_slot", slotRef: tied.slots[1].slotRef,
    set: { type: "note", pitchMidi: 62 }, breakTies });
  const kept = await change(false);
  const split = await change(true);
  const changedSlots = async (previewId: string) => (await run("get_preview_details", { previewId }) as
    { changes: { slots: { slot: number }[] }[] }).changes[0].slots.map(slot => slot.slot);
  assert.deepEqual(await changedSlots(kept.previewId), [1, 2]);
  assert.deepEqual(await changedSlots(split.previewId), [2]);
  await approve((await stage({ type: "resize_triplet", groupRef: tied.groupRef, spanSteps: 2 })).previewId);
  assert.equal((await read(4)).triplets[0].spanSteps, 2);
});

it("writes WAV with the same PCM as live DSP and keeps silent rest slots free of new attacks", async t => {
  const song = blank();
  song.bpm = 139;
  install(song, "s{1 0 3}");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chip1-triplet-wav-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { filePath } = await exportSongToWavWithChip(song, { dir });
  const wav = fs.readFileSync(filePath);
  assert.equal(wav.readUInt32LE(24), SAMPLE_RATE);
  const pcm = renderSongToPcm(song);
  assert.deepEqual(wav.subarray(44), Buffer.from(pcm.buffer));
  const synth = new ChipSynth(song);
  synth.setPlayMode("song");
  synth.start(true);
  const frames = synth.getCycleFrameCount();
  const live = new Int16Array(frames * 2);
  synth.renderBlock(live, frames, true);
  assert.deepEqual(live, pcm.subarray(0, frames * 2));
  const attacks = scheduleTriplets(song.patterns[0], 0, song.bpm, 0, SAMPLE_RATE);
  assert.equal(attacks.length, 2);
  assert.equal(attacks[1].frame, Math.round(2 * SAMPLE_RATE * 60 / song.bpm / 3));
  synth.dispose();
});
