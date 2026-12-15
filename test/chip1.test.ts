import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createTestApp } from "tui";
import { ChipSynth, SAMPLE_RATE } from "../src/audio/synth.ts";
import {
  encodeWav,
  exportSongToWavWithChip,
  renderSongToPcmWithChip,
} from "../src/audio/wav.ts";
import { buildQuantizedScore, splitSpanIntoDurations } from "../src/export/scoreModel.ts";
import { exportSongToWebScore } from "../src/export/webScore.ts";
import { generateChannelRiff } from "../src/model/generator.ts";
import {
  buildScoreTokens,
  channelToMml,
  parseMmlToNotes,
  resolveLetterPitch,
  resolveRelativeDegreePitch,
  scaleDegreeForMidi,
  toggleDottedDuration,
} from "../src/model/notation.ts";
import {
  createBlankSong,
  createC64CyberRun,
  createDungeonBoss,
  createNeonArcade,
  createOverworldQuest,
  createStarlightLullaby,
  SONG_PRESETS,
} from "../src/model/presets.ts";
import {
  adjustNoteLength,
  findNoteAt,
  loadSongFromFile,
  saveSongToFile,
  toggleNoteInPattern,
  UndoStack,
} from "../src/model/project.ts";
import {
  getVisiblePitches,
  isPitchInScale,
  midiToFreq,
  midiToName,
  nameToMidi,
} from "../src/model/theory.ts";
import { CHIP_ENGINES } from "../src/model/types.ts";
import { createChip1App } from "../src/ui/app.ts";

describe("Music Theory, Notation & MML", () => {
  it("converts MIDI notes, names, and frequencies accurately", () => {
    assert.equal(nameToMidi("A4"), 69);
    assert.equal(nameToMidi("C4"), 60);
    assert.equal(nameToMidi("Bb5"), 82);
    assert.equal(midiToName(60), "C4");
    assert.equal(midiToName(69), "A4");
    assert.ok(Math.abs(midiToFreq(69) - 440) < 0.001);
  });

  it("filters scale-locked pitches cleanly", () => {
    const cPent = getVisiblePitches(0, "pentMaj", true, 60, 72);
    assert.deepEqual(cPent, [72, 69, 67, 64, 62, 60]);
    assert.equal(isPitchInScale(61, 0, "pentMaj"), false);
    assert.equal(isPitchInScale(64, 0, "pentMaj"), true);
  });

  it("resolves handwritten note letters with relative octave & automatic key signature", () => {
    // Relative octave in C Major: E5 -> G5 -> C6 (nearest octave to G5 is C6, +5 semitones!)
    const e5 = resolveLetterPitch("e", 72, 0, "major")!;
    assert.equal(midiToName(e5), "E5");
    const g5 = resolveLetterPitch("g", e5, 0, "major")!;
    assert.equal(midiToName(g5), "G5");
    const c6 = resolveLetterPitch("c", g5, 0, "major")!;
    assert.equal(midiToName(c6), "C6");

    // Key signature auto-accidentals: G Major (root=7) -> 'f' resolves to F#!
    const fSharp = resolveLetterPitch("f", 67, 7, "major")!;
    assert.equal(midiToName(fSharp), "F#4");

    // D Harmonic Minor (root=2) -> 'b' resolves to A#/Bb, 'c' resolves to C#!
    const bFlat = resolveLetterPitch("b", 69, 2, "harmonicMin")!;
    assert.equal(bFlat % 12, 10); // Bb
    const cSharp = resolveLetterPitch("c", 74, 2, "harmonicMin")!;
    assert.equal(cSharp % 12, 1); // C#

    assert.equal(toggleDottedDuration(2), 3);
    assert.equal(toggleDottedDuration(4), 6);

    // Directional relative 1..7 pitch model (C Major):
    // First note: 5 @ Oct 5 = G5
    const relG5 = resolveRelativeDegreePitch(5, 0, null, 5, "auto", 0, "major")!;
    assert.equal(midiToName(relG5), "G5");
    // Default (상식적인 관계 5 > 3): G5 -> E5!
    const relE5 = resolveRelativeDegreePitch(3, 0, relG5, 5, "auto", 0, "major")!;
    assert.equal(midiToName(relE5), "E5");
    // Explicit "up" (올라감): G5 -> E6 (한 옥타브 위 미!)
    const relE6 = resolveRelativeDegreePitch(3, 0, relG5, 5, "up", 0, "major")!;
    assert.equal(midiToName(relE6), "E6");
    // Explicit "down" (내려감): E5 -> G4 (한 옥타브 아래 솔!)
    const relG4 = resolveRelativeDegreePitch(5, 0, relE5, 5, "down", 0, "major")!;
    assert.equal(midiToName(relG4), "G4");
    // Same degree with up / down / same:
    assert.equal(midiToName(resolveRelativeDegreePitch(5, 0, relG5, 5, "up", 0, "major")!), "G6");
    assert.equal(midiToName(resolveRelativeDegreePitch(5, 0, relG5, 5, "down", 0, "major")!), "G4");
    assert.equal(midiToName(resolveRelativeDegreePitch(5, 0, relG5, 5, "same", 0, "major")!), "G5");
    // Sharp 4 (Shift+4) and Flat 6 (Option+6):
    assert.equal(midiToName(resolveRelativeDegreePitch(4, 1, relG5, 5, "auto", 0, "major")!), "F#5");
    assert.equal(midiToName(resolveRelativeDegreePitch(6, -1, relG5, 5, "auto", 0, "major")!), "G#5");
    // 8/9/0 are rejected
    assert.equal(resolveRelativeDegreePitch(8, 0, relG5, 5, "auto", 0, "major"), null);
    assert.equal(scaleDegreeForMidi(nameToMidi("G5"), 5, 0, "major"), 5);
  });

  it("serializes and parses melodic and drum MML accurately", () => {
    const notes = parseMmlToNotes("o5 l8 e g > c8. < b16 a g e d", 0, 16, 5);
    assert.equal(notes.length, 8);
    assert.equal(midiToName(notes[0].pitch), "E5");
    assert.equal(midiToName(notes[2].pitch), "C6");
    assert.equal(notes[2].length, 3); // 8. = 3 steps
    assert.equal(midiToName(notes[3].pitch), "B5");
    assert.equal(notes[3].length, 1); // 16 = 1 step

    const mmlOut = channelToMml(notes, 0, 16);
    assert.ok(mmlOut.includes("e"));
    assert.ok(mmlOut.includes("c8."));

    const drums = parseMmlToNotes("k+h . h . s+h . h .", 3, 16);
    assert.equal(drums.filter((d) => d.step === 0).length, 2); // Kick + HiHat stacked
    assert.equal(drums.filter((d) => d.step === 4).length, 2); // Snare + HiHat stacked

    const tokens = buildScoreTokens(notes, 0, 16, 0, "major");
    assert.ok(tokens.some((t) => t.pitchLabel.includes("3")));
    assert.equal(tokens[2].pitchLabel, "1", "G5 to C6 is already the nearest motion");
    assert.equal(buildScoreTokens(notes, 0, 16, 0, "major", [], "octave")[2].pitchLabel, "↑1");
  });

  it("starts Blank Canvas in C major", () => {
    const song = createBlankSong();
    assert.equal(song.rootNote, 0);
    assert.equal(song.scale, "major");
  });

  it("loads all 6 multi-chip presets", () => {
    assert.equal(SONG_PRESETS.length, 6);
    for (const song of [
      createOverworldQuest(),
      createStarlightLullaby(),
      createNeonArcade(),
      createDungeonBoss(),
      createC64CyberRun(),
      createBlankSong(),
    ]) {
      assert.equal(song.version, 1);
      assert.equal(song.channels.length, 4);
      assert.ok(song.chip);
      assert.ok(song.patterns.length >= 6);
    }
  });
});

describe("Project Editing, Generator, Undo & Save/Load", () => {
  it("toggles notes, adjusts lengths, and supports undo/redo", () => {
    const song = createBlankSong();
    const undo = new UndoStack();
    const p = song.patterns[0];

    undo.push(song);
    const added = toggleNoteInPattern(p, 0, 4, 72, 2);
    assert.equal(added.added, true);
    assert.ok(findNoteAt(p.notes[0], 4, 72));
    assert.ok(findNoteAt(p.notes[0], 5, 72));

    const grown = adjustNoteLength(p, 0, 4, 72, 2);
    assert.equal(grown?.length, 4);

    const prev = undo.undo(song);
    assert.ok(prev);
    assert.equal(prev.patterns[0].notes[0].length, 0);

    const redone = undo.redo(prev);
    assert.ok(redone);
    assert.equal(redone.patterns[0].notes[0].length, 1);
  });

  it("does not insert or extend a melodic note over the next note", () => {
    const pattern = createBlankSong().patterns[0];
    toggleNoteInPattern(pattern, 0, 5, 76, 2);
    assert.equal(toggleNoteInPattern(pattern, 0, 1, 72, 8).note?.length, 4);
    assert.equal(adjustNoteLength(pattern, 0, 1, 72, -2)?.length, 2);
    assert.equal(adjustNoteLength(pattern, 0, 1, 72, 8)?.length, 4);
    assert.deepEqual(pattern.notes[0].map(({ step, length }) => [step, length]), [[1, 4], [5, 2]]);
  });

  it("generates in-key riffs for all 4 channels", () => {
    const song = createBlankSong();
    for (const ch of [0, 1, 2, 3] as const) {
      const notes = generateChannelRiff(song, ch, 16, () => 0.42);
      assert.ok(notes.length > 0);
      for (const n of notes) {
        if (ch < 3) {
          assert.equal(isPitchInScale(n.pitch, song.rootNote, song.scale), true);
        } else {
          assert.ok(n.pitch >= 0 && n.pitch <= 7);
        }
      }
    }
  });

  it("saves and reloads .chip.json including sound chip choice", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chip1-test-"));
    try {
      const song = createC64CyberRun();
      const saved = saveSongToFile(song, tmpDir);
      const loaded = loadSongFromFile(saved.filePath);
      assert.equal(loaded.title, "C64 Cyber Run");
      assert.equal(loaded.chip, "sid");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Real Open-Source Hardware Sound Chips (tetorica-fm2612 WASM)", () => {
  for (const { id: chipId } of CHIP_ENGINES) {
    it(`synthesizes real audible stereo audio on ${chipId.toUpperCase()}`, async () => {
      const song = createOverworldQuest();
      song.chip = chipId;
      const synth = new ChipSynth(song);
      try {
        const loaded = await synth.setChipEngine(chipId);
        assert.equal(loaded, chipId);
        synth.setPlayMode("pattern");
        synth.start(true);

        const frames = 4096;
        const pcm = new Int16Array(frames * 2);
        synth.renderBlock(pcm, frames);

        let peak = 0;
        for (let i = 0; i < pcm.length; i++) {
          const v = Math.abs(pcm[i]);
          if (v > peak) peak = v;
        }
        assert.ok(peak > 1200, `${chipId} should produce clear audio, got peak=${peak}`);
        assert.ok(synth.masterLevel > 0.03);
      } finally {
        synth.dispose();
      }
    });
  }

  it("exports valid RIFF WAV rendered directly through real NES 2A03 WASM chip", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chip1-wav-"));
    try {
      const song = createOverworldQuest();
      song.chip = "nes";
      const pcm = await renderSongToPcmWithChip(song, { mode: "pattern", patternIndex: 0 });
      const wavBuf = encodeWav(pcm, SAMPLE_RATE, 2);
      assert.equal(wavBuf.subarray(0, 4).toString("ascii"), "RIFF");
      assert.equal(wavBuf.subarray(8, 12).toString("ascii"), "WAVE");

      const exported = await exportSongToWavWithChip(song, {
        mode: "pattern",
        patternIndex: 0,
        dir: tmpDir,
      });
      assert.ok(fs.existsSync(exported.filePath));
      assert.ok(exported.durationSec > 1.5);
      assert.ok(exported.bytes > 100_000);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("CHIP-1 TUI Handwritten Pen Mode & Multi-Chip UI (createTestApp)", () => {
  it("shares tempo, mixer, transport and channel actions between buttons and shortcuts", (t) => {
    const ctrl = createChip1App({ initialSong: createBlankSong(), headlessAudio: true });
    t.after(() => ctrl.dispose());
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 32 });
    const click = (label: string, delta = 0) => {
      const at = app.find(label);
      assert.ok(at, `Visible control: ${label}`);
      app.click(at.x + delta, at.y);
    };

    const tempo = "BPM 128 [-][+]";
    click(tempo, tempo.length - 2);
    assert.equal(ctrl.state.song.bpm, 132);
    app.type("(");
    assert.equal(ctrl.state.song.bpm, 128);
    app.type("v+");
    assert.equal(ctrl.state.song.bpm, 132);
    app.type("-");
    assert.equal(ctrl.state.song.bpm, 128);

    click("[M]");
    assert.equal(ctrl.state.song.channels[0].muted, true);
    app.type("m");
    assert.equal(ctrl.state.song.channels[0].muted, false);
    click("[S]");
    assert.equal(ctrl.state.song.channels[0].solo, true);
    app.type("s");
    assert.equal(ctrl.state.song.channels[0].solo, false);

    click("[PAT ]");
    assert.equal(ctrl.state.playMode, "song");
    app.press("ctrl+p");
    assert.equal(ctrl.state.playMode, "pattern");
    click("▶ PLAY");
    assert.equal(ctrl.state.synth.getPlaybackState().playing, true);
    app.type(" ");
    assert.equal(ctrl.state.synth.getPlaybackState().playing, false);

    app.type("v1b");
    assert.equal(ctrl.state.inputMode, "rhythm");
    app.type("p");
    assert.equal(ctrl.state.playMode, "song");
    assert.equal(ctrl.state.inputMode, "rhythm");
    click("F4 DRUMS");
    assert.equal(ctrl.state.activeChannel, 3);
    assert.equal(ctrl.state.inputMode, "pen");
    ctrl.state.cursorStep = 5;
    app.type("[");
    assert.equal(ctrl.state.activePattern, ctrl.state.song.patterns.length - 1);
    assert.equal(ctrl.state.cursorStep, 5);
    app.type("]");
    assert.equal(ctrl.state.activePattern, 0);
    assert.equal(ctrl.state.cursorStep, 0);
  });

  it("keeps editor keys and modal mouse isolation when using TUI toolbar controls", (t) => {
    const ctrl = createChip1App({ initialSong: createBlankSong(), locale: "ko", headlessAudio: true });
    t.after(() => ctrl.dispose());
    const app = createTestApp({ ...ctrl.options, columns: 136, rows: 34 });
    const click = (label: string) => {
      const at = app.find(label);
      assert.ok(at, label);
      app.click(at.x, at.y);
    };

    const initialLock = ctrl.state.scaleLock;
    click(initialLock ? "[LOCK]" : "[CHRO]");
    assert.equal(ctrl.state.scaleLock, !initialLock);
    app.press("ctrl+l");
    assert.equal(ctrl.state.scaleLock, initialLock);

    const initialGhosts = ctrl.state.showGhostNotes;
    click(initialGhosts ? "GHOST:ON" : "GHOST:OFF");
    assert.equal(ctrl.state.showGhostNotes, !initialGhosts);
    assert.equal(ctrl.state.statusText, ctrl.state.messages.status.ghostNotesChanged(!initialGhosts));
    app.press("tab");
    assert.equal(ctrl.state.activeChannel, 1);
    app.press("shift+tab");
    assert.equal(ctrl.state.activeChannel, 0);
    app.press("space");
    assert.equal(ctrl.state.synth.getPlaybackState().playing, true);
    assert.equal(ctrl.state.showGhostNotes, !initialGhosts);
    app.press("space");

    click("[KO]");
    assert.equal(ctrl.state.dialog, "language");
    click("▶ PLAY"); // Behind the dialog, but outside its visible box.
    assert.equal(ctrl.state.dialog, "language");
    assert.equal(ctrl.state.synth.getPlaybackState().playing, false);
    app.press("escape");
    click("▶ PLAY");
    assert.equal(ctrl.state.synth.getPlaybackState().playing, true);
  });

  it("snaps the Swing slider only on a gesture that starts on its track", (t) => {
    const song = createBlankSong();
    song.swing = 0.273; // A valid saved value outside the five UI stops.
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
    t.after(() => ctrl.dispose());
    const app = createTestApp({ ...ctrl.options, columns: 78, rows: 24 });
    const label = app.find("SWING");
    const readout = app.find("27.3%");
    assert.ok(label && readout && label.y === readout.y);
    const y = label.y;
    const left = label.x + "SWING ".length;
    const right = readout.x - 2;
    const report = (code: number, x: number, end = "M") => `\x1b[<${code};${x + 1};${y + 1}${end}`;
    assert.equal(ctrl.isDirty(), false);
    app.input(report(32, left) + report(0, left, "m"));
    assert.equal(song.swing, 0.273, "a drag entering from outside the slider must not change swing");

    app.input(report(0, left));
    assert.equal(song.swing, 0);
    for (const [index, swing] of [0.04, 0.08, 0.14, 0.2].entries()) {
      app.input(report(32, left + Math.round((right - left) * (index + 1) / 4)));
      assert.equal(song.swing, swing);
    }
    app.input(report(0, right, "m") + report(32, left));
    assert.equal(song.swing, 0.2, "release ends the slider gesture");
    app.press("tab");
    assert.equal(ctrl.state.activeChannel, 1);
    assert.equal(song.swing, 0.2);
  });

  it("selects mixer tabs without redirecting editor arrows or mix switches", (t) => {
    const song = createBlankSong();
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
    t.after(() => ctrl.dispose());
    const app = createTestApp({ ...ctrl.options, columns: 62, rows: 18 });
    const lead = app.find("[M]");
    const bass = app.find(`F3 ${song.channels[2].name}`);
    assert.ok(lead && bass);
    app.click(bass.x, bass.y);
    assert.equal(ctrl.state.activeChannel, 2);
    assert.ok(app.find(`▸F3 ${song.channels[2].name}`));
    assert.equal(ctrl.isDirty(), false);
    app.type("v");
    app.press("right");
    assert.equal(ctrl.state.activeChannel, 2);
    assert.equal(ctrl.state.cursorStep, 1);
    app.click(lead.x, lead.y);
    assert.equal(song.channels[0].muted, true);
    assert.equal(ctrl.state.activeChannel, 2);
    app.press("tab");
    assert.equal(ctrl.state.activeChannel, 3);
    app.press("f1");
    assert.equal(ctrl.state.activeChannel, 0);
    assert.ok(app.find(`▸F1 ${song.channels[0].name}`));
  });

  it("folds song groups without editing and opens a saved leaf only after approval", (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chip1-song-tree-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const saved = createBlankSong();
    saved.title = "Tree Test Song";
    const { filePath } = saveSongToFile(saved, dir);
    const ctrl = createChip1App({ initialSong: createBlankSong(), headlessAudio: true, saveDir: dir });
    t.after(() => ctrl.dispose());
    const app = createTestApp({ ...ctrl.options, columns: 62, rows: 19 });
    app.type("1");
    const draft = structuredClone(ctrl.state.song);
    app.input("\x0f"); // Ctrl+O through the real terminal key parser.
    assert.equal(ctrl.state.dialog, "songs");
    const presets = app.find("Built-in presets");
    assert.ok(presets);
    app.click(presets.x, presets.y);
    assert.equal(app.find("Overworld Quest · NES"), null, "clicking the branch label folds it");
    app.press("end"); // Highlight the saved song, but don't load it.
    const file = app.find(`♪ Saved: ${path.basename(filePath)}`);
    assert.ok(file);
    app.press("left"); // Move to parent, then collapse it with Enter.
    app.press("enter");
    assert.equal(app.find(`♪ Saved: ${path.basename(filePath)}`), null);
    assert.equal(ctrl.state.dialog, "songs");
    assert.deepEqual(ctrl.state.song, draft);
    app.press("right");
    app.press("right");
    app.press("enter");
    assert.equal(ctrl.state.dialog, "unsaved");
    assert.deepEqual(ctrl.state.song, draft);
    app.press("down");
    app.press("enter"); // Discard the draft and complete the requested open.
    assert.equal(ctrl.state.dialog, null);
    assert.deepEqual(ctrl.state.song, saved);
    assert.equal(ctrl.isDirty(), false);
  });

  it("supports handwritten sheet-music pen entry (C-B, durations, sharp/flat, tie, rest, drums, MML, chips)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chip1-ui-"));
    try {
      let quitCalled = false;
      const blank = createBlankSong();
      blank.scale = "major";
      blank.rootNote = 0; // C Major

      const ctrl = createChip1App({
        initialSong: blank,
        headlessAudio: true,
        exportDir: tmpDir,
        saveDir: tmpDir,
        onQuit: () => {
          quitCalled = true;
        },
      });
      await ctrl.initChip();

      const app = createTestApp({
        ...ctrl.options,
        columns: 120,
        rows: 34,
      });

      const screen0 = app.screen().join("\n");
      assert.ok(screen0.includes("CHIP-1"));
      assert.ok(screen0.includes("✎ Pitch"));
      assert.ok(screen0.includes("NES 2A03"));

      // 1. Left-hand duration keys (q/a/s/d/f) + BOTH Shift+F/D/S/A and Option+f/d/s/a dotted (x1.5)
      app.type("f");
      assert.equal(ctrl.state.defaultNoteLen, 16);
      app.type("F"); // Shift+F = dotted 4 beats (24 steps)
      assert.equal(ctrl.state.defaultNoteLen, 24);
      app.type("d");
      assert.equal(ctrl.state.defaultNoteLen, 8);
      app.type("D"); // Shift+D = dotted 2 beats (12 steps)
      assert.equal(ctrl.state.defaultNoteLen, 12);
      app.type("s");
      assert.equal(ctrl.state.defaultNoteLen, 4);
      app.type("S"); // Shift+S = dotted 1 beat (6 steps)
      assert.equal(ctrl.state.defaultNoteLen, 6);
      app.press("shift+a"); // Kitty-style shift+a = dotted half beat (3 steps)
      assert.equal(ctrl.state.defaultNoteLen, 3);
      app.type("A"); // Standard terminal Shift+A = dotted half beat (3 steps)
      assert.equal(ctrl.state.defaultNoteLen, 3);
      app.press("alt+s"); // Option+s = dotted 1 beat (6 steps)
      assert.equal(ctrl.state.defaultNoteLen, 6);
      app.type("∂"); // macOS Option+d = dotted 2 beats (12 steps)
      assert.equal(ctrl.state.defaultNoteLen, 12);
      app.type("ƒ"); // macOS Option+f = dotted 4 beats (24 steps)
      assert.equal(ctrl.state.defaultNoteLen, 24);
      app.type("å"); // macOS Option+a = dotted half beat (3 steps)
      assert.equal(ctrl.state.defaultNoteLen, 3);
      app.type("q");
      assert.equal(ctrl.state.defaultNoteLen, 1);
      app.type("a"); // 반박 (2 steps)
      assert.equal(ctrl.state.defaultNoteLen, 2);

      // 2. Relative 1-7 pitches + Directional relations (auto / up / down / same) + Sharp / Flat!
      // Write 5 (G5), then 3 (auto: 5>3 -> E5), then post-edit with Shift+↑ -> E6!
      app.type("53");
      const ch0Notes = ctrl.state.song.patterns[0].notes[0];
      assert.equal(ch0Notes.length, 2);
      assert.equal(midiToName(ch0Notes[0].pitch), "G5");
      assert.equal(midiToName(ch0Notes[1].pitch), "E5");
      app.press("shift+up");
      assert.equal(midiToName(ch0Notes[1].pitch), "E6"); // 5 -> [올라감] 3 = 한 옥타브 위 미!

      // Prefix relation: press ↓ (down) then 3 -> E5 (one octave down from E6!)
      app.press("down");
      assert.equal(ctrl.state.penRelation, "down");
      app.type("3");
      assert.equal(midiToName(ch0Notes[2].pitch), "E5");
      assert.equal(ctrl.state.penRelation, "auto");

      // Sharp via Shift+4 ($) -> F#5, Flat via macOS Option+6 (§) -> G#5/Ab5
      app.type("$§");
      assert.equal(midiToName(ch0Notes[3].pitch), "F#5");
      assert.equal(midiToName(ch0Notes[4].pitch), "G#5");

      // Option+6 via alt+6 also works (Esc+ terminal mode)
      app.press("alt+6");
      assert.equal(midiToName(ch0Notes[5].pitch), "G#5");

      // 8 and 9 do NOT insert melodic notes (while 0 IS Rest!)
      const beforeIgnored = ch0Notes.length;
      app.type("89");
      assert.equal(ch0Notes.length, beforeIgnored);

      // Tie (t) extends last written note, Rest (0) advances cursor, Backspace erases & rewinds
      const prevLen = ch0Notes[5].length;
      app.type("t");
      assert.equal(ch0Notes[5].length, prevLen + 2);
      const stepBeforeRest = ctrl.state.cursorStep;
      const patBeforeRest = ctrl.state.activePattern;
      app.type("0");
      const expectedTotal = patBeforeRest * 16 + stepBeforeRest + 2;
      assert.equal(ctrl.state.activePattern * 16 + ctrl.state.cursorStep, expectedTotal);
      // Rewind back to P1 if 0 flowed into P2 before testing backspace on ch0Notes[5]
      ctrl.state.activePattern = 0;
      ctrl.state.cursorStep = ch0Notes[5].step;
      app.press("backspace");
      assert.equal(ctrl.state.song.patterns[0].notes[0].length, 5);

      // From G#5, the nearest tonic is C6. C5 now requires an explicit downward prefix.
      const scoreScreen = app.screen().join("\n");
      assert.ok(scoreScreen.includes("1 C6"));
      assert.ok(!scoreScreen.includes("1 C5"));
      assert.ok(scoreScreen.includes("q:♬¼"));
      assert.ok(scoreScreen.includes("f:◉4"));

      // Switch to CH4 Drums via F4 and write beats using Shift+K stack + 1-7 + r rest
      app.press("f4");
      assert.equal(ctrl.state.activeChannel, 3);
      ctrl.state.cursorStep = 0;
      app.type("K5r2"); // Shift+K (stack Kick) + 5 (HiHat, adv) + r (rest) + 2 (Snare, adv)
      const drums = ctrl.state.song.patterns[0].notes[3];
      assert.equal(drums.filter((d) => d.step === 0).length, 2);
      assert.equal(drums.filter((d) => d.step === 2 && d.pitch === 1).length, 1);

      // Switch to empty CH2 via F2, open MML dialog (Ctrl+M), type MML live into tui Input, press Enter
      app.press("f2");
      app.press("ctrl+m");
      assert.equal(ctrl.state.dialog, "mml");
      app.type("c e g c");
      app.press("enter");
      assert.equal(ctrl.state.dialog, null);
      assert.equal(ctrl.state.song.patterns[0].notes[1].length, 4);

      // Open Chip Picker (Ctrl+I), select Game Boy DMG
      app.press("ctrl+i");
      assert.equal(ctrl.state.dialog, "chip");
      assert.ok(app.screen().join("\n").includes("HARDWARE SOUND CHIP"));
      app.press("down");
      app.press("enter");
      assert.equal(ctrl.state.dialog, null);
      assert.equal(ctrl.state.song.chip, "gameboy");

      // Toggle PEN <-> GRID mode via 'v'
      app.type("v");
      assert.equal(ctrl.state.inputMode, "grid");
      assert.ok(app.screen().join("\n").includes("GRID"));
      app.type("v");
      assert.equal(ctrl.state.inputMode, "pen");

      // Option+Up / Option+Down live key modulation transposes rootNote + melodic notes together!
      const beforeRoot = ctrl.state.song.rootNote;
      const beforeFirstPitch = ctrl.state.song.patterns[0].notes[0][0].pitch;
      app.press("alt+up");
      assert.equal(ctrl.state.song.rootNote, (beforeRoot + 1) % 12);
      assert.equal(ctrl.state.song.patterns[0].notes[0][0].pitch, beforeFirstPitch + 1);
      app.press("alt+down");
      assert.equal(ctrl.state.song.rootNote, beforeRoot);
      assert.equal(ctrl.state.song.patterns[0].notes[0][0].pitch, beforeFirstPitch);

    // Help dialog & compact resize & quit (Ctrl+C)
      app.type("?");
      assert.equal(ctrl.state.dialog, "help");
      app.press("escape");
      app.resize(80, 24);
      assert.ok(app.screen().join("\n").includes("CHIP-1"));

      app.press("ctrl+c");
      assert.equal(quitCalled, false);
      assert.equal(ctrl.state.dialog, "unsaved");
      app.press("down");
      app.press("enter");
      assert.equal(quitCalled, true);

      ctrl.dispose();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("executes 2-pass Pitch Mode -> Rhythm Mode (17654321 -> B -> s å q ß a s s d) seamlessly across P1 & P2!", async () => {
    const blank = createBlankSong();
    blank.rootNote = 2; // D Major descending scale
    blank.scale = "major";

    const ctrl = createChip1App({
      initialSong: blank,
      headlessAudio: true,
    });
    await ctrl.initChip();
    ctrl.state.penOctave = 5; // Start at D6? Base Oct 5 -> D6 = (5+1)*12+2 = 74 -> D5; let's use Oct 5 (D5..D4)

    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 30 });

    // Pass 1 (<음정 모드>): type 17654321 (8 notes, default half-beat a = 2 steps -> fills P1!)
    app.type("17654321");
    assert.equal(ctrl.state.song.patterns[0].notes[0].length, 8);
    assert.deepEqual(
      ctrl.state.song.patterns[0].notes[0].map((n) => midiToName(n.pitch)),
      ["D5", "C#5", "B4", "A4", "G4", "F#4", "E4", "D4"],
    );
    // Auto-advanced into P2 step 0 without overwriting P1!
    assert.equal(ctrl.state.activePattern, 1);
    assert.equal(ctrl.state.cursorStep, 0);

    // Go back to P1, then enter Rhythm mode at its first note (D5).
    app.type("[b");
    assert.equal(ctrl.state.inputMode, "rhythm");
    assert.equal(ctrl.state.activePattern, 0);
    assert.equal(ctrl.state.rhythmNoteIndex, 0);
    assert.ok(app.screen().join("\n").includes("♫ Rhythm"));

    // Pass 2 (<박자 모드>): stamp baroque dotted rhythm across 2 patterns:
    // s (4) + Option+a (3) + q (1) + Option+s (6) + a (2)  [= 16 steps -> P1!]
    // + s (4) + s (4) + d (8)                              [= 16 steps -> P2!]
    app.type("såqßassd");

    const p1Notes = ctrl.state.song.patterns[0].notes[0];
    const p2Notes = ctrl.state.song.patterns[1].notes[0];

    assert.equal(p1Notes.length, 5);
    assert.deepEqual(
      p1Notes.map((n) => [midiToName(n.pitch), n.step, n.length]),
      [
        ["D5", 0, 4],
        ["C#5", 4, 3],
        ["B4", 7, 1],
        ["A4", 8, 6],
        ["G4", 14, 2],
      ],
    );

    assert.equal(p2Notes.length, 3);
    assert.deepEqual(
      p2Notes.map((n) => [midiToName(n.pitch), n.step, n.length]),
      [
        ["F#4", 0, 4],
        ["E4", 4, 4],
        ["D4", 8, 8],
      ],
    );

    // Automatically switched to Song Mode & populated song.order = [0, 1] so Space plays both bars!
    assert.equal(ctrl.state.playMode, "song");
    assert.deepEqual(ctrl.state.song.order, [0, 1]);

    // Press 'b' again to return to Pitch Mode!
    app.type("b");
    assert.equal(ctrl.state.inputMode, "pen");

    ctrl.dispose();
  });

  it("handles 0 (Rest) in Pitch Mode AND lets Rhythm Mode stamp the rest's exact beat duration!", async () => {
    const blank = createBlankSong();
    blank.rootNote = 0; // C Major
    blank.scale = "major";

    const ctrl = createChip1App({ initialSong: blank, headlessAudio: true });
    await ctrl.initChip();
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 28 });

    // Pass 1: 1 2 3 0 5  (C5, D5, E5, REST, G5)
    app.type("12305");
    assert.deepEqual(
      ctrl.state.song.patterns[0].notes[0].map((n) => [midiToName(n.pitch), n.step]),
      [
        ["C5", 0],
        ["D5", 2],
        ["E5", 4],
        ["G5", 8], // 6..7 is the Rest created by '0'!
      ],
    );

    // Pass 2: Enter Rhythm Mode ('b') -> 5 events: [C5, D5, E5, REST(0), G5]
    // Stamp: a(2) a(2) s(4) d(8 -> REST becomes 2 full beats!) s(4 -> G5 flows into P2:0!)
    app.type("baasds");

    assert.deepEqual(
      ctrl.state.song.patterns[0].notes[0].map((n) => [midiToName(n.pitch), n.step, n.length]),
      [
        ["C5", 0, 2],
        ["D5", 2, 2],
        ["E5", 4, 4],
      ],
    );
    // Steps 8..15 of P1 are the 2-beat REST, and G5 landed cleanly on P2 step 0 with length 4!
    assert.deepEqual(
      ctrl.state.song.patterns[1].notes[0].map((n) => [midiToName(n.pitch), n.step, n.length]),
      [["G5", 0, 4]],
    );

    ctrl.dispose();
  });

  it("scrolls visible Piano Roll pitches immediately via mouse wheel (up/down) without snapping back", async () => {
    const song = createOverworldQuest();
    const ctrl = createChip1App({ initialSong: song, headlessAudio: true });
    await ctrl.initChip();
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 26 });

    const initialPenRef = ctrl.state.penRefMidi;

    // 1. Melody notes like C6 are visible in the widened C1..C9 range
    const startScreen = app.screen().join("\n");
    assert.ok(startScreen.includes("C6"), "Overworld Quest lead C6 should be visible");

    // 2. Single wheel-down tick immediately shifts visible pitches lower (not waiting for cursor!)
    const s0 = ctrl.state.scrollRow;
    app.wheel(60, 12, "down");
    assert.equal(ctrl.state.scrollRow, s0 + 1);
    assert.equal(ctrl.state.penRefMidi, initialPenRef, "Scrolling must not alter penRefMidi");

    // 3. Scroll down 6 more rows, then single wheel-up immediately shifts back up by 1!
    for (let i = 0; i < 6; i++) app.wheel(60, 12, "down");
    const midScroll = ctrl.state.scrollRow;
    assert.equal(midScroll, s0 + 7);
    app.wheel(60, 12, "up");
    assert.equal(ctrl.state.scrollRow, midScroll - 1);

    // 4. Scroll all the way down (even when hovering over sidebar) -> reaches C2 without snapping back
    for (let i = 0; i < 60; i++) {
      app.wheel(5, 10, "down");
    }
    const botScroll = ctrl.state.scrollRow;
    assert.ok(botScroll > 10, `Scrolling down should reach lower octaves, got ${botScroll}`);
    const botScreen = app.screen().join("\n");
    assert.ok(botScreen.includes("C2"), "Bottom scroll view should reveal C2");

    // 5. Scroll all the way back up to top (scrollRow === 0)
    for (let i = 0; i < 80; i++) {
      app.wheel(60, 12, "up");
    }
    assert.equal(ctrl.state.scrollRow, 0);
    assert.ok(app.screen().join("\n").includes("C9"));

    // 6. Clickable ▼ scrollbar arrow scrolls down 3 rows
    const downBtn = app.find("▼");
    assert.ok(downBtn, "Scrollbar ▼ button should be rendered");
    app.click(downBtn.x, downBtn.y);
    assert.equal(ctrl.state.scrollRow, 3);

    ctrl.dispose();

    // 7. Tall 56-row terminal (e.g. full-height Rex/Ghostty) with SCALE LOCK ON still scrolls smoothly!
    const tallCtrl = createChip1App({ initialSong: createOverworldQuest(), headlessAudio: true });
    await tallCtrl.initChip();
    const tallApp = createTestApp({ ...tallCtrl.options, columns: 160, rows: 56 });
    const tallInit = tallCtrl.state.scrollRow;
    assert.ok(tallApp.screen().join("\n").includes("▲"), "Scrollbar ▲ should be visible on tall 56-row screen");
    assert.ok(tallApp.screen().join("\n").includes("▼"), "Scrollbar ▼ should be visible on tall 56-row screen");
    tallApp.wheel(80, 25, "down");
    tallApp.wheel(80, 25, "down");
    assert.equal(tallCtrl.state.scrollRow, tallInit + 2);
    tallApp.wheel(80, 25, "up");
    assert.equal(tallCtrl.state.scrollRow, tallInit + 1);
    tallCtrl.dispose();
  });

  it("never crashes on extreme MIDI pitches (0..127 including F0 and G9) across all sound engines", async () => {
    for (const { id: chipId } of CHIP_ENGINES) {
      const song = createOverworldQuest();
      song.chip = chipId;
      const synth = new ChipSynth(song);
      try {
        await synth.setChipEngine(chipId);
        for (const ch of [0, 1, 2] as const) {
          for (const midi of [0, 12, 17, 21, 24, 33, 36, 60, 106, 108, 114, 116, 120, 127]) {
            synth.triggerPreview(ch, midi, 2);
          }
        }
        const pcm = new Int16Array(1024 * 2);
        synth.renderBlock(pcm, 1024);
        // Verify NES 2A03 $4001/$4005=$08 sweep-negate fix makes G2 (43) & A1 (33) genuinely audible!
        if (chipId === "nes") {
          for (const lowMidi of [43, 33]) {
            synth.triggerPreview(0, lowMidi, 2);
            const lowPcm = new Int16Array(2048 * 2);
            synth.renderBlock(lowPcm, 2048);
            let lowPeak = 0;
            for (let i = 0; i < lowPcm.length; i++) lowPeak = Math.max(lowPeak, Math.abs(lowPcm[i]));
            assert.ok(lowPeak > 1000, `NES CH0 MIDI ${lowMidi} should be audible, got peak=${lowPeak}`);
          }
        }
      } finally {
        synth.dispose();
      }
    }
  });

  it("quantizes all presets into exact 16-step bars and exports standalone VexFlow HTML Web Score", async () => {
    // Odd duration decomposition & beat-aligned rest splitting
    assert.deepEqual(splitSpanIntoDurations(0, 12, false), [12]);
    assert.deepEqual(splitSpanIntoDurations(0, 14, false), [12, 2]);
    assert.deepEqual(splitSpanIntoDurations(0, 5, false), [4, 1]);
    assert.deepEqual(splitSpanIntoDurations(3, 5, true), [1, 4]);

    for (const preset of SONG_PRESETS) {
      const q = buildQuantizedScore(preset.create());
      assert.ok(q.totalBars >= 1);
      for (const m of q.measures) {
        for (let ch = 0; ch < 4; ch++) {
          const sum = m.channels[ch].reduce((acc, ev) => acc + ev.steps, 0);
          assert.equal(sum, 16, `${preset.id} bar ${m.barIndex} ch${ch} must sum to 16 steps`);
        }
      }
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "chip1-score-"));
    try {
      const song = createOverworldQuest();
      const res = await exportSongToWebScore(song, { dir: tmpDir, embedAudio: true });
      assert.ok(fs.existsSync(res.filePath));
      assert.equal(res.bars, song.order.length);
      assert.equal(res.hasEmbeddedAudio, true);
      const html = fs.readFileSync(res.filePath, "utf8");
      assert.ok(html.includes("Overworld Quest — CHIP-1 Web Score"));
      assert.ok(html.includes("vexflow-bravura"));
      assert.ok(html.includes("data:audio/wav;base64,"));

      const noAudioRes = await exportSongToWebScore(song, {
        outputPath: path.join(tmpDir, "lite.html"),
        embedAudio: false,
        defaultTheme: "neon",
      });
      assert.equal(noAudioRes.hasEmbeddedAudio, false);
      const liteHtml = fs.readFileSync(noAudioRes.filePath, "utf8");
      assert.ok(liteHtml.includes('data-theme="neon"'));
      assert.ok(!liteHtml.includes("data:audio/wav;base64,"));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
