import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestApp, widthOf } from "tui";
import { createBlankSong } from "../src/model/presets.ts";
import { createChip1App } from "../src/ui/app.ts";

const entrypoint = fileURLToPath(new URL("../src/index.ts", import.meta.url));
function testHome(t: TestContext): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "chip1-i18n-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

const configEnv = (home: string) => ({ HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, "xdg") });
const cli = (home: string, ...args: string[]) =>
  spawnSync(process.execPath, [entrypoint, ...args], {
    env: { ...process.env, ...configEnv(home) },
    encoding: "utf8",
    timeout: 5_000,
  });

describe("CLI language option", () => {
  it("defaults to English and resolves the language before printing help", (t) => {
    const home = testHome(t);
    const english = cli(home, "--help");
    assert.equal(english.status, 0);
    assert.match(english.stdout, /Usage:/);
    assert.match(english.stdout, /--lang <en\|ko>/);
    assert.equal(cli(home, "--lang", "en", "-h").stdout, english.stdout);

    const korean = cli(home, "--help", "--lang", "ko");
    assert.equal(korean.status, 0);
    assert.match(korean.stdout, /사용법:/);
    assert.equal(cli(home, "--lang", "ko", "--help").stdout, korean.stdout);
    assert.equal(cli(home, "--lang=ko", "--help").stdout, korean.stdout);
    assert.deepEqual(fs.readdirSync(home), [], "help and a one-shot override do not write settings");
  });

  it("rejects unsupported and missing language values without starting the app", (t) => {
    const home = testHome(t);
    for (const args of [["--lang", "fr", "--help"], ["--lang"], ["--lang="], ["--lang", "--help"]]) {
      const result = cli(home, ...args);
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /--lang requires either en or ko/);
    }
  });
});

describe("TUI language picker", () => {
  it("switches in either direction without changing the song or editor mode", (t) => {
    const ctrl = createChip1App({ initialSong: createBlankSong(), headlessAudio: true });
    t.after(() => ctrl.dispose());
    const app = createTestApp({ ...ctrl.options, columns: 52, rows: 24 });
    const click = (label: string) => {
      const target = app.find(label);
      assert.ok(target, `Visible target: ${label}`);
      app.click(target.x, target.y);
    };

    app.press("f5");
    assert.ok(app.find("English") && app.find("한국어"));
    app.press("escape");
    assert.equal(ctrl.state.dialog, null);
    assert.equal(ctrl.state.locale, "en");

    app.type("1");
    const song = JSON.stringify(ctrl.state.song);
    assert.equal(ctrl.isDirty(), true);

    click("[EN]");
    click("한국어");
    assert.equal(ctrl.state.locale, "ko");
    assert.ok(app.find("[KO]") && app.find("✎ 음정"));

    const newSession = createChip1App({ headlessAudio: true });
    t.after(() => newSession.dispose());
    assert.equal(newSession.state.locale, "en", "a new session keeps the default");

    app.type("b");
    assert.equal(ctrl.state.inputMode, "rhythm");
    assert.match(ctrl.state.statusText, /박자 모드/);

    click("[KO]");
    click("English");
    assert.equal(ctrl.state.locale, "en");
    assert.ok(app.find("[EN]") && app.find("♫ Rhythm"));
    assert.equal(ctrl.state.inputMode, "rhythm");
    assert.equal(JSON.stringify(ctrl.state.song), song);
    assert.equal(ctrl.isDirty(), true);
  });
});

const uiCopy = {
  en: {
    pitch: "✎ Pitch",
    rhythm: "♫ Rhythm",
    footerHint: "Space Play",
    help: "CHIP-1 Score & Chip Shortcuts",
    example: "Try it: 17654321",
    unsaved: "Unsaved changes",
    saveQuit: "Save and quit",
    discardQuit: "Quit without saving",
    saveOpen: "Save and open",
    discardOpen: "Open without saving",
    cancel: "Cancel",
    recovery: "Ctrl+C Force quit (write recovery copy)",
    nothingToUndo: "Nothing to undo",
    defaultLength: "Default note length → 3 steps",
  },
  ko: {
    pitch: "✎ 음정",
    rhythm: "♫ 박자",
    footerHint: "Space 재생",
    help: "CHIP-1 악보와 사운드 칩 단축키",
    example: "따라 하기: 17654321",
    unsaved: "저장하지 않은 변경 사항",
    saveQuit: "저장하고 종료",
    discardQuit: "저장하지 않고 종료",
    saveOpen: "저장하고 열기",
    discardOpen: "저장하지 않고 열기",
    cancel: "취소",
    recovery: "Ctrl+C 강제 종료(복구본 저장)",
    nothingToUndo: "되돌릴 작업이 없습니다.",
    defaultLength: "기본 음 길이 → 3스텝",
  },
} as const;

for (const locale of ["en", "ko"] as const) {
  const copy = uiCopy[locale];
  describe(`TUI locale: ${locale}`, () => {
    it("fits the localized badge and scrollable help on a narrow terminal", () => {
      const ctrl = createChip1App({ locale, initialSong: createBlankSong(), headlessAudio: true });
      try {
        const app = createTestApp({ ...ctrl.options, columns: 52, rows: 24 });
        const badge = app.find(copy.pitch);
        assert.ok(badge && badge.y < 23);
        assert.ok(app.screen().at(-1)?.includes(copy.pitch));

        app.type("?");
        assert.ok(app.find(copy.help));
        app.press("end");
        assert.ok(app.find(copy.example));
        app.press("escape");
        assert.equal(ctrl.state.dialog, null);

        app.type("1");
        // Click the last display cell, which may be the second cell of a Hangul syllable.
        app.click(badge.x + widthOf(copy.pitch) - 1, badge.y);
        assert.equal(ctrl.state.inputMode, "rhythm");
        assert.ok(app.screen().slice(0, -1).some(line => line.includes(copy.rhythm)));
      } finally {
        ctrl.dispose();
      }
    });

    it("localizes editing status messages", () => {
      const ctrl = createChip1App({ locale, initialSong: createBlankSong(), headlessAudio: true });
      try {
        const app = createTestApp({ ...ctrl.options, columns: 120, rows: 26 });
        app.press("ctrl+z");
        assert.equal(ctrl.state.statusText, copy.nothingToUndo);
        app.type("v");
        ctrl.state.defaultNoteLen = 2;
        app.type(">");
        assert.equal(ctrl.state.statusText, copy.defaultLength);
      } finally {
        ctrl.dispose();
      }
    });

    it("renders the footer and both unsaved prompts without changing the song title", () => {
      const song = createBlankSong();
      song.title = "테스트 곡";
      let quits = 0;
      const ctrl = createChip1App({ locale, initialSong: song, headlessAudio: true, onQuit: () => { quits++; } });
      try {
        const app = createTestApp({ ...ctrl.options, columns: 120, rows: 26 });
        const footer = app.screen().at(-1) ?? "";
        assert.ok(footer.includes(copy.pitch));
        assert.ok(footer.includes(copy.footerHint));

        app.type("1");
        app.press("ctrl+c");
        assert.ok(app.find(copy.unsaved));
        assert.ok(app.find(copy.saveQuit));
        assert.ok(app.find(copy.discardQuit));
        assert.ok(app.find(copy.cancel));
        assert.ok(app.find(copy.recovery));
        assert.ok(app.find("“테스트 곡”"));
        app.press("escape");
        assert.equal(quits, 0);
        assert.equal(ctrl.state.song.title, song.title);

        const next = createBlankSong();
        next.title = "Next song";
        ctrl.state.openSong?.(next, null);
        app.frame.redraw();
        app.settle();
        assert.ok(app.find(copy.saveOpen));
        assert.ok(app.find(copy.discardOpen));
        app.press("down");
        app.press("enter");
        assert.equal(ctrl.state.song.title, next.title);
        assert.equal(quits, 0);
      } finally {
        ctrl.dispose();
      }
    });
  });
}
