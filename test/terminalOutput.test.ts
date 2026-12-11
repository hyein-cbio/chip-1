import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestApp } from "tui";
import { createBlankSong } from "../src/model/presets.ts";
import { stripUnsafeText } from "../src/model/songSchema.ts";
import { createChip1App } from "../src/ui/app.ts";

const entrypoint = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const unsafeOutput = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;

function testHome(t: TestContext): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "chip1-terminal-output-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

const configEnv = (home: string) => ({ HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, "xdg") });
const cli = (home: string, ...args: string[]) => {
  const result = spawnSync(process.execPath, [entrypoint, ...args], {
    env: { ...process.env, ...configEnv(home) },
    encoding: "utf8",
    timeout: 15_000,
  });
  assert.ifError(result.error);
  return result;
};

describe("Terminal output sanitization", () => {
  it("strips unsafe characters and optionally preserves newlines", () => {
    const text = "Boss! 한글 /tmp/a b.chip.json";
    const unsafe = `${String.fromCharCode(1, 7, 127, 133)}${text}`;
    assert.equal(stripUnsafeText(unsafe), text);
    assert.equal(stripUnsafeText(`before\n${String.fromCharCode(1, 7, 127, 133)}after`, true), "before\nafter");
    assert.equal(stripUnsafeText(`before\nafter`), "beforeafter");
  });

  it("sanitizes malformed song errors printed by the CLI", (t) => {
    const home = testHome(t);
    const file = path.join(home, "broken.chip.json");
    fs.writeFileSync(file, `${String.fromCharCode(1, 7)} not json`);

    const result = cli(home, file);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Invalid CHIP-1 song file/);
    assert.match(result.stderr, /broken\.chip\.json/);
    assert.doesNotMatch(result.stderr, unsafeOutput);
  });

  it("sanitizes nonexistent file paths in CLI errors", (t) => {
    const home = testHome(t);
    const missing = path.join(home, `missing${String.fromCharCode(7)}.chip.json`);

    const result = cli(home, missing);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /ENOENT/);
    assert.match(result.stderr, /missing/);
    assert.doesNotMatch(result.stderr, unsafeOutput);
  });

  it("sanitizes filenames in successful CLI export messages", { skip: process.platform === "win32" }, (t) => {
    const home = testHome(t);
    const file = path.join(home, `score${String.fromCharCode(7)}.html`);
    const result = cli(home, "--export-score", file, "--no-audio");
    assert.equal(result.status, 0, result.stderr);
    assert.ok(fs.existsSync(file));
    assert.match(result.stdout, /score\.html/);
    assert.doesNotMatch(result.stdout, unsafeOutput);
  });

  it("sanitizes song load errors shown in the TUI status", async (t) => {
    const dir = testHome(t);
    fs.writeFileSync(path.join(dir, "broken.chip.json"), `${String.fromCharCode(1, 7)} not json`);
    const ctrl = createChip1App({ initialSong: createBlankSong(), headlessAudio: true, saveDir: dir });
    t.after(() => ctrl.dispose());
    await ctrl.initChip();
    const app = createTestApp({ ...ctrl.options, columns: 120, rows: 30 });

    app.press("ctrl+o");
    assert.equal(ctrl.state.dialog, "songs");
    assert.ok(app.find("♪ Saved: broken.chip.json"));
    app.press("end");
    app.press("enter");

    assert.match(ctrl.state.statusText, /^Load error/);
    assert.doesNotMatch(ctrl.state.statusText, /[\u0000-\u001f\u007f-\u009f]/);
  });
});

describe("CLI options", () => {
  it("accepts --option=value, runs all three exports, and refuses to overwrite a song", { skip: process.platform === "win32" }, (t) => {
    const home = testHome(t);
    const song = path.join(home, "song.chip.json");
    fs.writeFileSync(song, JSON.stringify({ version: 1, title: "Mini", patterns: [{}], channels: [] }));
    const wav = path.join(home, "mini.wav");
    const score = path.join(home, "mini.html");
    const midi = path.join(home, "mini.mid");
    const result = cli(home, song, `--export-wav=${wav}`, "--export-score", score, "--no-audio", "--export-midi", midi);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(fs.existsSync(wav) && fs.existsSync(score));
    assert.equal(fs.readFileSync(midi).toString("ascii", 0, 4), "MThd");
    assert.match(result.stdout, /Exported Web Score "Mini"[\s\S]*Exported "Mini"[\s\S]*Exported MIDI "Mini"/);

    const before = fs.readFileSync(song);
    const alias = path.join(home, "song.mid");
    fs.linkSync(song, alias);
    for (const target of [song, alias, path.join(home, "other.chip.json")]) {
      const refused = cli(home, song, "--export-midi", target);
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, /Not exporting over a song file/);
    }
    assert.deepEqual(fs.readFileSync(song), before);
  });

  it("rejects a shared output through a directory alias before writing either export", { skip: process.platform === "win32" }, (t) => {
    const home = testHome(t);
    const dir = path.join(home, "real");
    const alias = path.join(home, "alias");
    fs.mkdirSync(dir);
    fs.symlinkSync(dir, alias);
    const target = path.join(dir, "same.out");
    const result = cli(home, "--export-score", path.join(alias, "same.out"), "--no-audio", "--export-midi", target);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /need different files/);
    assert.equal(fs.existsSync(target), false);
  });

  it("exports MIDI on its own in the selected locale", (t) => {
    const home = testHome(t);
    const target = path.join(home, "내보내기.mid");
    const result = cli(home, "--lang", "ko", "--export-midi", target);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /MIDI 내보내기 완료/);
    assert.equal(fs.readFileSync(target).toString("ascii", 0, 4), "MThd");
  });

  it("rejects unknown options, missing values, and invalid choices without starting the editor", (t) => {
    const home = testHome(t);
    for (const [args, message] of [
      [["--export-wav"], /argument missing/],
      [["--export-midi"], /argument missing/],
      [["--frobnicate"], /Unknown option '--frobnicate'/],
      [["--headless=yes"], /does not take an argument/],
      [["--theme", "dark"], /--theme requires either paper or neon/],
      [["--chip", "nope"], /--chip requires one of: nes,/],
      [["--preset", "nope"], /--preset requires one of: overworld,/],
      [["a.chip.json", "b.chip.json"], /Open one song file at a time/],
      [["--export-score", "same.out", "--export-wav", "same.out"], /need different files/],
      [["--export-wav", "same.out", "--export-midi", "same.out"], /need different files/],
      [["--export-score", "same.out", "--export-midi", "same.out"], /need different files/],
      [["--theme", "neon"], /--theme only applies with --export-score/],
      [["--no-audio", "--export-wav", "x.wav"], /--no-audio only applies with --export-score/],
      [["song.chip.json", "--preset", "neon"], /--preset only applies when no song file is opened/],
      [["--export-wav", "x.wav", "--headless"], /--headless does not apply to --export-wav/],
      [["--export-wav", "x.wav", "--mcp-session", "abc"], /--mcp-session does not apply to --export-wav/],
    ] as const) {
      const result = cli(home, ...args);
      assert.equal(result.status, 1, args.join(" "));
      assert.equal(result.stdout, "");
      assert.match(result.stderr, message);
    }
  });

  it("prints the reason for a bad song file without a stack trace", (t) => {
    const home = testHome(t);
    const result = cli(home, path.join(home, "missing.chip.json"));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^Invalid CHIP-1 song file: .*ENOENT/);
    assert.doesNotMatch(result.stderr, /\n\s+at /);
  });
});
