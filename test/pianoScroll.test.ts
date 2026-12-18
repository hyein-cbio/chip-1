import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { createTestApp } from "tui";
import { createBlankSong } from "../src/model/presets.ts";
import { createChip1App } from "../src/ui/app.ts";
import { getChannelRows, scrollPianoRoll } from "../src/ui/state.ts";

const channels = [0, 1, 2, 3] as const;

function setup(t: TestContext) {
  const ctrl = createChip1App({ initialSong: createBlankSong(), headlessAudio: true });
  t.after(() => ctrl.dispose());
  const { state } = ctrl;
  const height = 26;
  const app = createTestApp({ ...ctrl.options, columns: 120, rows: height });
  const pitches = () => getChannelRows(state);
  const lastOffset = () => Math.max(0, pitches().length - state.pianoGridRows);
  const snapshot = () => ({
    pen: state.penRefMidi,
    song: structuredClone(state.song),
    dirty: ctrl.isDirty(),
    revision: state.undo.revision,
    undo: state.undo.canUndo,
    redo: state.undo.canRedo,
  });

  function checkView() {
    const { scrollRow, cursorRow, pianoGridRows: visible } = state;
    assert.ok(scrollRow >= 0 && scrollRow <= lastOffset());
    assert.ok(cursorRow >= scrollRow && cursorRow < scrollRow + visible);
    const pitch = pitches()[cursorRow];
    assert.ok(pitch !== undefined);
    const cell = state.hitRegions.find((r) => r.pianoCell?.pitch === pitch);
    assert.ok(cell, "cursor pitch has a rendered cell");
    const up = app.find("▲");
    const down = app.find("▼");
    if (!lastOffset()) {
      assert.equal(up, null);
      assert.equal(down, null);
      return;
    }
    assert.ok(up && down);
    assert.equal(cell.rect.y, up.y + cursorRow - scrollRow);
    assert.equal(down.y, up.y + visible - 1);
    const track = Array.from({ length: visible - 2 }, (_, i) => app.cell(up.x, up.y + i + 1).text).join("");
    assert.match(track, /^│*┃+│*$/);
    if (scrollRow === 0) assert.ok(track.startsWith("┃"));
    if (scrollRow === lastOffset()) assert.ok(track.endsWith("┃"));
  }

  function edge(direction: "up" | "down") {
    const before = snapshot();
    const end = direction === "up" ? 0 : lastOffset();
    const page = () => app.press(direction === "up" ? "pageup" : "pagedown");
    const wheel = () => {
      const cell = state.hitRegions.find((r) => r.pianoCell);
      assert.ok(cell);
      app.wheel(cell.rect.x, cell.rect.y, direction);
    };
    const click = () => {
      const arrow = app.find(direction === "up" ? "▲" : "▼");
      assert.ok(arrow);
      app.click(arrow.x, arrow.y);
    };
    function advance(step: number, act: () => void) {
      const remaining = Math.abs(end - state.scrollRow);
      const cursor = state.cursorRow;
      act();
      assert.equal(Math.abs(end - state.scrollRow), Math.max(0, remaining - step));
      if (!remaining) assert.equal(state.cursorRow, cursor);
      checkView();
    }
    const wheelStep = !state.scaleLock && state.activeChannel !== 3 ? 2 : 1;
    advance(wheelStep, wheel);
    if (lastOffset()) advance(3, click);
    while (state.scrollRow !== end) advance(6, page);
    // All input paths must be no-ops at the boundary.
    advance(6, page);
    advance(wheelStep, wheel);
    if (lastOffset()) advance(3, click);
    assert.deepEqual(snapshot(), before);
  }

  return { app, state, pitches, snapshot, checkView, edge, height };
}

for (const channel of channels) {
  it(`CH${channel + 1}: keeps the cursor visible across key, Scale Lock and viewport changes`, (t) => {
    const { app, state, pitches, snapshot, checkView, edge, height } = setup(t);
    app.press((["f1", "f2", "f3", "f4"] as const)[channel]);
    assert.equal(state.activeChannel, channel);
    checkView();
    edge("up");
    edge("down");
    // The key picker is available on melodic channels only.
    if (channel === 3) app.press("f1");
    app.press("k");
    app.press("down");
    app.press("down");
    app.press("escape");
    assert.equal(state.song.rootNote, 2);
    if (channel === 3) app.press("f4");
    assert.equal(state.activeChannel, channel);
    const chrome = height - state.pianoGridRows;
    for (const locked of [true, false, true]) {
      if (state.scaleLock !== locked) app.press("ctrl+l");
      assert.equal(state.scaleLock, locked);
      checkView();
      const before = snapshot();
      app.resize(100, 15);
      checkView();
      edge("up");
      edge("down");
      const cursor = state.cursorRow;
      app.resize(100, 14);
      assert.ok(!state.hitRegions.some((r) => r.pianoCell));
      app.resize(132, 31);
      assert.equal(state.cursorRow, cursor);
      checkView();
      for (const spare of [-1, 0, 1]) {
        const rows = pitches().length + spare;
        app.resize(120, chrome + rows);
        assert.equal(state.pianoGridRows, rows);
        checkView();
        edge("up");
        edge("down");
      }
      app.resize(120, height);
      checkView();
      assert.deepEqual(snapshot(), before);
    }
  });
}

it("adding, deleting and undoing an accidental toggles a single row of overflow", (t) => {
  const { app, state, pitches, snapshot, checkView, edge, height } = setup(t);
  const n = pitches().length;
  app.resize(120, height + n - state.pianoGridRows);
  assert.equal(state.pianoGridRows, n);
  checkView();
  app.type("1£3");
  assert.equal(pitches().length, n + 1);
  edge("down");
  assert.equal(state.scrollRow, 1);
  const cell = state.hitRegions.find((r) => r.pianoCell?.step === 2 && r.pianoCell.pitch === 75);
  assert.ok(cell);
  const mouse = `\x1b[<2;${cell.rect.x + 1};${cell.rect.y + 1}`;
  app.input(mouse + "M" + mouse + "m");
  assert.equal(pitches().length, n);
  assert.ok(!pitches().includes(75));
  checkView();
  app.press("ctrl+z");
  assert.ok(state.undo.canRedo);
  assert.equal(pitches().length, n + 1);
  assert.ok(pitches().includes(75));
  checkView();
  const before = snapshot();
  edge("down");
  app.resize(100, 15);
  edge("up");
  edge("down");
  assert.deepEqual(snapshot(), before);
});

it("scrollPianoRoll moves only as far as available and keeps visible cursors fixed at every legal offset", (t) => {
  const { state, pitches, snapshot } = setup(t);
  const before = snapshot();
  for (const channel of channels) {
    state.activeChannel = channel;
    for (const locked of [true, false]) {
      state.scaleLock = locked;
      const n = pitches().length;
      for (const visible of [1, 2, 3, 14, n - 1, n, n + 1]) {
        state.pianoGridRows = visible;
        const max = Math.max(0, n - visible);
        for (let top = 0; top <= max; top++) {
          for (const cursor of [top, Math.min(n, top + visible) - 1]) {
            for (const delta of [-n, -6, -2, -1, 0, 1, 2, 6, n]) {
              state.scrollRow = top;
              state.cursorRow = cursor;
              const moved = scrollPianoRoll(state, delta);
              const room = delta < 0 ? top : max - top;
              const distance = Math.min(Math.abs(delta), room);
              assert.equal(moved, distance > 0);
              assert.equal(state.scrollRow, top + Math.sign(delta) * distance);
              const first = state.scrollRow;
              const last = Math.min(first + visible, n) - 1;
              assert.ok(state.cursorRow >= first && state.cursorRow <= last);
              if (cursor >= first && cursor <= last) assert.equal(state.cursorRow, cursor);
              else assert.equal(state.cursorRow, cursor < first ? first : last);
            }
          }
        }
      }
    }
  }
  assert.deepEqual(snapshot(), before);
});
