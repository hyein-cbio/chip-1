import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { createTestApp } from "tui";
import { createHardwareChipDriver, TARGET_SAMPLE_RATE } from "../src/audio/chips.ts";
import { exportSongToWavWithChip } from "../src/audio/wav.ts";
import { exportSongToWebScore } from "../src/export/webScore.ts";
import { createBlankSong } from "../src/model/presets.ts";
import { loadSongFromFile, saveSongToFile } from "../src/model/project.ts";
import { createDefaultChannels, type ExpansionChipId } from "../src/model/types.ts";
import { createChip1App } from "../src/ui/app.ts";

const engines = ["segapsg", "ay8910", "huc6280", "ym3812", "ymf262", "ym2151"] as const satisfies readonly ExpansionChipId[];
const rms = (samples: Float32Array) => Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);

for (const id of engines) {
  it(`${id} renders each melodic lane without the drum kit and honors its stereo capabilities`, async (t) => {
    const driver = await createHardwareChipDriver(id);
    assert.ok(driver);
    assert.equal(driver.id, id);
    t.after(() => driver.dispose());
    const config = createDefaultChannels();
    const left = new Float32Array(4096);
    const right = new Float32Array(left.length);
    const render = () => driver.renderStereo(left, right, left.length);
    render();
    assert.equal(rms(left) + rms(right), 0);

    for (const ch of [0, 1, 2] as const) {
      const pan = ch === 1 ? 1 : -1;
      driver.noteOn(ch, ch === 2 ? 48 : 69, 0.85, { ...config[ch], pan });
      render();
      if (id === "ay8910" || id === "ym3812") {
        assert.deepEqual(left, right, "mono chip output must be duplicated");
        assert.ok(rms(left) > 0.015);
      } else {
        assert.ok(rms(pan < 0 ? left : right) > 0.015);
        assert.equal(rms(pan < 0 ? right : left), 0);
      }
      driver.allNotesOff();
      // The FM hardware envelopes have a release tail.
      for (let i = 0; i < 24; i++) render();
      assert.ok(rms(left) + rms(right) < 0.001);
    }
    driver.noteOn(0, 69, 1, { ...config[0], volume: 0 });
    render();
    assert.ok(rms(left) + rms(right) < 0.001);
  });

  it(`${id} survives a project round trip and exports audible 44.1 kHz stereo WAV`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chip1-chip-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const song = createBlankSong();
    song.chip = id;
    song.patterns[0].notes[0].push({ step: 0, pitch: 69, length: 2, velocity: 1 });
    const loaded = loadSongFromFile(saveSongToFile(song, dir).filePath);
    assert.deepEqual(loaded, song);
    const exported = await exportSongToWavWithChip(loaded, { dir });
    const wav = fs.readFileSync(exported.filePath);
    assert.equal(wav.toString("ascii", 0, 4), "RIFF");
    assert.equal(wav.readUInt16LE(22), 2);
    assert.equal(wav.readUInt32LE(24), 44_100);
    assert.ok(wav.subarray(44).some((byte) => byte !== 0));

    if (id === "huc6280") {
      const score = await exportSongToWebScore(loaded, { dir });
      const html = fs.readFileSync(score.filePath, "utf8");
      assert.equal(score.hasEmbeddedAudio, true);
      assert.match(html, /PC Engine HuC6280/);
      assert.match(html, /data:audio\/wav;base64,UklGR/);
    }
  });
}

for (const id of ["segapsg", "huc6280"] as const) {
  it(`${id} renders a native hi-hat and silences it at its frame deadline`, async (t) => {
    const driver = await createHardwareChipDriver(id);
    assert.ok(driver);
    t.after(() => driver.dispose());
    const drums = createDefaultChannels()[3];
    assert.equal(driver.triggerDrum(4, 1, drums), true);
    const l = new Float32Array(4096);
    const r = new Float32Array(l.length);
    driver.renderStereo(l, r, l.length);
    const end = Math.round(0.027 * TARGET_SAMPLE_RATE);
    assert.ok(rms(l.subarray(0, end)) > 0.01);
    assert.equal(rms(l.subarray(end)) + rms(r.subarray(end)), 0);
    assert.equal(driver.triggerDrum(0, 1, drums), false, "kick uses the built-in kit");
  });
}

it("the chip picker can reach the last engine by keyboard on a compact terminal", async (t) => {
  const controller = createChip1App({ initialSong: createBlankSong(), locale: "ko", headlessAudio: true });
  t.after(() => controller.dispose());
  await controller.initChip();
  const app = createTestApp({ ...controller.options, columns: 52, rows: 14 });
  app.press("ctrl+i");
  assert.ok(app.find("하드웨어 사운드 칩"));
  app.press("end");
  assert.ok(app.find("Sharp X68000 YM2151 OPM"));
  app.press("enter");
  assert.equal(controller.state.song.chip, "ym2151");
  assert.equal(await controller.initChip(), "ym2151");
});
