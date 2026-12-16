import assert from "node:assert/strict";
import { it } from "node:test";
import { createTestApp } from "tui";
import { EditorSession } from "../src/mcp/editor.ts";
import { EditError, parseTool } from "../src/mcp/tools.ts";
import { buildScoreTokens } from "../src/model/notation.ts";
import { createBlankSong } from "../src/model/presets.ts";
import { parseTriplet } from "../src/model/triplets.ts";
import { createChip1App } from "../src/ui/app.ts";

it("keeps fifths in the bass register, moves the register on arrows and overrides only the active channel", (t) => {
  const controller = createChip1App({ initialSong: createBlankSong(), headlessAudio: true });
  t.after(() => controller.dispose());
  const app = createTestApp({ ...controller.options, columns: 100, rows: 32 });
  const pitches = (channel: number) => controller.state.song.patterns[0].notes[channel].map((n) => n.pitch);
  app.press("f3");
  app.type("q1515w15x1");
  assert.deepEqual(pitches(2), [36, 43, 36, 43, 48, 55, 36]);
  app.press("f7");
  app.type("5");
  assert.equal(pitches(2).at(-1), 31);
  app.press("f2");
  app.type("15");
  assert.deepEqual(pitches(1), [60, 55]);
  app.press("f7");
  app.type("1");
  assert.equal(pitches(1).at(-1), 48);
  assert.equal(controller.state.pitchModes[0], "nearest");
  assert.equal(controller.state.pitchModes[2], "nearest");
});

it("redraws the same pitches in the ribbon, gutter and direction badge when F7 changes notation", (t) => {
  const controller = createChip1App({ initialSong: createBlankSong(), headlessAudio: true });
  t.after(() => controller.dispose());
  const app = createTestApp({ ...controller.options, columns: 120, rows: 38 });
  app.press("f3");
  app.type("q151w1x1");
  const original = structuredClone(controller.state.song);
  assert.ok(app.find("1 5 1 ↑1"));
  assert.ok(app.find("↓1 0"));
  assert.ok(app.find(" 5 G2"));
  assert.equal(app.find("↑5 G3"), null);
  assert.equal(app.find("↓5 G1"), null);
  app.press("up");
  assert.ok(app.find("↑ +1 Oct"));
  assert.ok(app.find("↑5 G3"));
  assert.equal(app.find(" 5 G2"), null);
  assert.equal(app.find("↓5 G1"), null);
  app.press("f7");
  assert.ok(app.find("1 ↗5 ↘1 ↗1"));
  assert.ok(app.find("↘1 0"));
  assert.equal(app.find("↗5 G2"), null);
  assert.ok(app.find(" 5 G1"));
  app.press("down");
  assert.ok(app.find("↘ Down"));
  assert.ok(app.find("↘5 G1"));
  assert.equal(app.find("↗5 G2"), null);
  app.press("escape");
  assert.ok(app.find(" 5 G1"));
  assert.deepEqual(controller.state.song, original);
  app.type("w");
  assert.ok(app.find("↗5 G2"));
  app.type("5");
  assert.equal(app.find("↗5 G2"), null);
  assert.ok(app.find(" 5 G2"));
});

it("keeps the preceding bar's pitch across rests and triplets, including a descending tritone", () => {
  const group = parseTriplet("s{1 0 5}", 0, (degree) => (degree === 1 ? 57 : 64));
  const notes = [{ step: 4, pitch: 58, length: 4, velocity: 0.8 }];
  const labels = (mode: "nearest" | "octave") => buildScoreTokens(notes, 2, 8, 9, "major", [group], mode, 45).map((t) => t.pitchLabel);
  assert.deepEqual(labels("nearest"), ["↗1", "0", "↗5", "↘1♯"]);
  assert.deepEqual(labels("octave"), ["↑1", "0", "5", "1♯"]);
});

it("resolves MCP degrees in step order relative to the tonic, including overrides and explicit MIDI anchors", async (t) => {
  const song = createBlankSong();
  song.rootNote = 9;
  const controller = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => controller.dispose());
  const session = new EditorSession(controller.mcp);
  const run = (name: string, input: object) => session.run(parseTool(name, input), new AbortController().signal);
  const { songId, revision } = (await run("get_song_context", {})) as { songId: string; revision: number };
  const note = (step: number, pitch: object | number) => ({ step, pitch, length: 1, velocity: 0.8 });
  const op = {
    type: "replace_notes",
    bar: 1,
    track: "bass",
    notes: [note(1, { degree: 5 }), note(0, { degree: 1, octave: 3 }), note(2, { degree: 1 }), note(3, 69), note(4, { degree: 5 })],
  };
  const preview = async (operation: object) => {
    const { previewId } = (await run("preview_edit", { songId, revision, operations: [operation] })) as { previewId: string };
    const { changes } = (await run("get_preview_details", { previewId })) as { changes: { after: { pitch: number } }[] };
    return changes.map((c) => c.after.pitch);
  };
  assert.deepEqual(await preview(op), [57, 64, 57, 69, 76]);
  assert.deepEqual(await preview({ ...op, track: "lead" }), [57, 52, 57, 69, 64]);
  assert.deepEqual(await preview({ ...op, pitchMode: "nearest" }), [57, 52, 57, 69, 64]);
  assert.deepEqual(await preview({ ...op, track: "harmony", pitchMode: "octave" }), [57, 64, 57, 69, 76]);
  assert.deepEqual(
    await preview({ ...op, notes: [note(0, 57), note(1, { degree: 5, relation: "up" }), note(2, { degree: 1 })] }),
    [57, 76, 69],
  );
  await assert.rejects(preview({ ...op, track: "drums" }));
  await assert.rejects(preview({ ...op, pitchMode: "random" }));
  assert.deepEqual(song.patterns[0].notes[2], []);
});

it("uses the edited note as reference and counts rests when assigning MCP triplet arrows", async (t) => {
  const song = createBlankSong();
  song.patterns[0].notes[2].push({ step: 0, pitch: 48, length: 1, velocity: 0.8 });
  const controller = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => controller.dispose());
  const session = new EditorSession(controller.mcp);
  const run = (name: string, input: object) => session.run(parseTool(name, input), new AbortController().signal);
  const { songId, revision } = (await run("get_song_context", {})) as { songId: string; revision: number };
  const position = { bar: 1, beat: 1, track: "bass" };
  const edit = { type: "edit_note", position, set: { relative: { degree: 5 } } };
  const group = { type: "put_triplet", position: { ...position, beat: 2 }, notation: "s{1 0 5}", octave: 3 };
  const preview = async (...operations: object[]) => {
    const { previewId } = (await run("preview_edit", { songId, revision, operations })) as { previewId: string };
    const { changes } = (await run("get_preview_details", { previewId })) as {
      changes: [{ after: { pitch: number } }, { after: { slots: { pitch?: number }[] } }];
    };
    return [changes[0].after.pitch, ...changes[1].after.slots.map((slot) => slot.pitch)];
  };
  assert.deepEqual(await preview(edit, group), [55, 48, undefined, 55]);
  assert.deepEqual(await preview({ ...edit, pitchMode: "nearest" }, { ...group, relations: ["auto", "auto", "up"] }), [
    43,
    48,
    undefined,
    67,
  ]);
  await assert.rejects(preview({ ...edit, set: { ...edit.set, pitchMidi: 72 } }, group));
});

it("uses nearest for lead and harmony triplets unless fixed octaves are requested", async (t) => {
  for (const high of [false, true]) {
    const song = createBlankSong();
    song.rootNote = high ? 11 : 0;
    const controller = createChip1App({ initialSong: song, headlessAudio: true });
    t.after(() => controller.dispose());
    const session = new EditorSession(controller.mcp);
    const run = (name: string, input: object) => session.run(parseTool(name, input), new AbortController().signal);
    const { songId, revision } = (await run("get_song_context", {})) as { songId: string; revision: number };
    const previewPitches = async (track: string, pitchMode?: "octave") => {
      const op = {
        type: "put_triplet",
        position: { bar: 1, beat: 1, track },
        notation: high ? "s{7 4 7}" : "s{1 7 1}",
        octave: high ? 7 : 4,
        ...(pitchMode === undefined ? {} : { pitchMode }),
      };
      const { previewId } = (await run("preview_edit", { songId, revision, operations: [op] })) as { previewId: string };
      const { changes } = (await run("get_preview_details", { previewId })) as {
        changes: [{ after: { slots: { pitch: number }[] } }];
      };
      return changes[0].after.slots.map((slot) => slot.pitch);
    };
    const fixed = high ? [118, 112, 118] : [60, 71, 60];
    for (const track of ["lead", "harmony"]) {
      if (high) {
        await assert.rejects(previewPitches(track), (err) => err instanceof EditError && err.code === "INVALID_INPUT");
      } else {
        assert.deepEqual(await previewPitches(track), [60, 59, 60]);
      }
      assert.deepEqual(await previewPitches(track, "octave"), fixed);
    }
    assert.deepEqual(await previewPitches("bass"), fixed);
  }
});
