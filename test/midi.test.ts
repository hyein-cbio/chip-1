import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { createTestApp } from "tui";
import { exportSongToMidi } from "../src/export/midi.ts";
import { createBlankSong } from "../src/model/presets.ts";
import { parseTriplet, setTriplets } from "../src/model/triplets.ts";
import { createChip1App } from "../src/ui/app.ts";

function tempDir(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chip1-midi-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

interface Event {
  tick: number;
  status: number;
  meta?: number;
  data: number[];
}

function readMidi(file: string): Event[][] {
  const data = fs.readFileSync(file);
  assert.equal(data.toString("ascii", 0, 4), "MThd");
  assert.equal(data.readUInt32BE(4), 6);
  assert.equal(data.readUInt16BE(8), 1);
  assert.equal(data.readUInt16BE(10), 5);
  assert.equal(data.readUInt16BE(12), 480);
  let offset = 14;
  const tracks: Event[][] = [];
  while (offset < data.length) {
    assert.equal(data.toString("ascii", offset, offset + 4), "MTrk");
    const end = offset + 8 + data.readUInt32BE(offset + 4);
    offset += 8;
    const readByte = () => {
      assert.ok(offset < end && offset < data.length);
      return data.readUInt8(offset++);
    };
    const readVlq = () => {
      let value = 0;
      for (let count = 0; count < 4; count++) {
        const byte = readByte();
        value = 128 * value + (byte & 127);
        if (byte < 128) return value;
      }
      throw new Error("Invalid MIDI variable-length quantity");
    };
    const events: Event[] = [];
    let tick = 0;
    while (offset < end) {
      tick += readVlq();
      const status = readByte();
      if (status === 0xff) {
        const meta = readByte();
        const length = readVlq();
        events.push({ tick, status, meta, data: Array.from({ length }, readByte) });
      } else {
        assert.ok((status & 0xf0) === 0x80 || (status & 0xf0) === 0x90);
        const payload = [readByte(), readByte()];
        assert.ok(payload.every(byte => byte < 128));
        events.push({ tick, status, data: payload });
      }
    }
    assert.equal(offset, end);
    assert.equal(events.at(-1)?.meta, 0x2f);
    assert.ok(!events.slice(0, -1).some(event => event.meta === 0x2f));
    tracks.push(events);
  }
  assert.equal(tracks.length, 5);
  return tracks;
}

const notesOn = (track: Event[]) => track.filter(event => (event.status & 0xf0) === 0x90);
const noteEvents = (track: Event[]) => track.filter(event => event.status < 0xff);

test("exports Type 1 with named tracks, tempo, percussion, arranged repeats, and trailing silence", (t) => {
  const song = createBlankSong();
  song.title = "DAW 작업";
  song.bpm = 100;
  song.order = [1, 0, 1, 2];
  song.channels[1].name = "화성";
  song.channels[1].muted = true;
  song.channels[2].solo = true;
  song.patterns[0].notes[0] = [{ step: 15, length: 4, pitch: 64, velocity: 0.5 }];
  song.patterns[1].notes[0] = [{ step: 4, length: 2, pitch: 60, velocity: 0.8 }];
  song.patterns[1].notes[1] = [{ step: 0, length: 2, pitch: 67, velocity: 0.7 }];
  song.patterns[0].notes[2] = [{ step: 0, length: 4, pitch: 43, velocity: 1 }];
  song.patterns[0].notes[3] = Array.from({ length: 8 }, (_, pitch) => ({ step: 0, length: 1, pitch, velocity: 1 }));
  song.patterns[3].notes[0] = [{ step: 0, length: 2, pitch: 80, velocity: 1 }];

  const dir = tempDir(t);
  const before = structuredClone(song);
  const result = exportSongToMidi(song, { dir });
  assert.deepEqual(song, before);
  assert.equal(result.filePath, path.join(dir, "daw-작업.mid"));
  assert.equal(result.bars, 4);
  assert.equal(result.bytes, fs.statSync(result.filePath).size);
  assert.equal(result.replaced, false);
  const [tempo, lead, harmony, bass, drums] = readMidi(result.filePath);
  assert.deepEqual([tempo, lead, harmony, bass, drums].map(track => Buffer.from(track[0].data).toString()),
    ["DAW 작업", "LEAD", "화성", "BASS", "DRUMS"]);
  assert.deepEqual(tempo.slice(1, 3), [
    { tick: 0, status: 0xff, meta: 0x51, data: [0x09, 0x27, 0xc0] },
    { tick: 0, status: 0xff, meta: 0x58, data: [4, 2, 24, 8] },
  ]);
  assert.deepEqual(noteEvents(lead).map(({ tick, status, data }) => [tick, status, ...data]), [
    [480, 0x90, 60, 102], [720, 0x80, 60, 0],
    [3720, 0x90, 64, 64], [4200, 0x80, 64, 0],
    [4320, 0x90, 60, 102], [4560, 0x80, 60, 0],
  ]);
  assert.deepEqual(notesOn(harmony).map(({ tick, status }) => [tick, status]), [[0, 0x91], [3840, 0x91]]);
  assert.deepEqual(notesOn(bass), [{ tick: 1920, status: 0x92, data: [43, 127] }]);
  assert.deepEqual(notesOn(drums).map(({ tick, status, data }) => [tick, status, data[0]]),
    [36, 38, 39, 42, 45, 46, 49, 58].map(pitch => [1920, 0x99, pitch]));
  assert.ok([tempo, lead, harmony, bass, drums].every(track => track.at(-1)?.tick === 7680));
  assert.equal(exportSongToMidi(song, { dir }).replaced, true);
});

test("exports triplet ties and rests on the swung grid without rounding to sixteenth steps", (t) => {
  const song = createBlankSong();
  song.swing = 0.2;
  const toMidi = (degree: number) => 59 + degree;
  setTriplets(song.patterns[0], 0, [
    parseTriplet("s{1&1 1}", 0, toMidi),
    parseTriplet("q{1 0 3}", 5, toMidi),
    parseTriplet("q{1 2 3}", 8, toMidi),
  ]);
  song.patterns[0].notes[0] = [{ step: 7, length: 1, pitch: 65, velocity: 1 }];
  const [, lead] = readMidi(exportSongToMidi(song, { dir: tempDir(t) }).filePath);
  assert.deepEqual(noteEvents(lead).map(({ tick, status, data }) => [tick, status, data[0]]), [
    [0, 0x90, 60], [320, 0x80, 60], [320, 0x90, 60], [480, 0x80, 60],
    [624, 0x90, 60], [656, 0x80, 60], [688, 0x90, 62], [720, 0x80, 62],
    [864, 0x90, 65], [960, 0x80, 65],
    [960, 0x90, 60], [1008, 0x80, 60], [1008, 0x90, 61], [1056, 0x80, 61],
    [1056, 0x90, 62], [1104, 0x80, 62],
  ]);
});

test("same-key overlaps cannot leave a Note Off in a later attack or create a velocity-zero attack", (t) => {
  const song = createBlankSong();
  song.patterns[0].notes[0] = [
    { step: 0, length: 8, pitch: 60, velocity: 1 },
    { step: 2, length: 1, pitch: 60, velocity: 0 },
    { step: 2, length: 2, pitch: 60, velocity: 0 },
    { step: 15, length: 3, pitch: 62, velocity: 0.5 },
  ];
  const [, lead] = readMidi(exportSongToMidi(song, { dir: tempDir(t) }).filePath);
  assert.deepEqual(noteEvents(lead).map(({ tick, status, data }) => [tick, status, ...data]), [
    [0, 0x90, 60, 127], [240, 0x80, 60, 0], [240, 0x90, 60, 1], [480, 0x80, 60, 0],
    [1800, 0x90, 62, 64], [2160, 0x80, 62, 0],
  ]);
  assert.equal(lead.at(-1)?.tick, 2160);
});

test("toolbar and F6 export the live full arrangement in Pattern mode without saving the song", (t) => {
  const exportDir = tempDir(t);
  const ctrl = createChip1App({ initialSong: createBlankSong(), headlessAudio: true, exportDir, locale: "ko" });
  t.after(() => ctrl.dispose());
  ctrl.state.song.order = [0, 0];
  ctrl.state.song.patterns[0].notes[0] = [{ step: 0, length: 1, pitch: 60, velocity: 1 }];
  assert.equal(ctrl.state.playMode, "pattern");
  assert.equal(ctrl.isDirty(), true);
  const app = createTestApp({ ...ctrl.options, columns: 160, rows: 30 });
  const button = app.find("[MIDI]");
  assert.ok(button);
  app.click(button.x, button.y);
  assert.match(ctrl.state.statusText, /MIDI 저장 완료/);
  assert.deepEqual(fs.readdirSync(exportDir), ["untitled-chip.mid"]);
  const file = path.join(exportDir, "untitled-chip.mid");
  assert.deepEqual(notesOn(readMidi(file)[1]).map(event => event.tick), [0, 1920]);
  app.resize(54, 24);
  app.press("f6");
  assert.match(ctrl.state.statusText, /이전 파일 교체/);
  assert.equal(ctrl.isDirty(), true);
});
