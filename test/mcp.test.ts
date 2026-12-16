import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { it } from "node:test";
import { setImmediate as yieldEventLoop } from "node:timers/promises";
import { createTestApp } from "tui";
import { getChipPitchRange } from "../src/audio/chipDriver.ts";
import { EditorSession } from "../src/mcp/editor.ts";
import { listenForMcp } from "../src/mcp/listener.ts";
import { callEditor, endpoint } from "../src/mcp/local.ts";
import { EditError, parseTool } from "../src/mcp/tools.ts";
import { createBlankSong } from "../src/model/presets.ts";
import { CHIP_ENGINES, createEmptyPattern, MAX_ORDER_LENGTH, MAX_PATTERNS } from "../src/model/types.ts";
import { createChip1App } from "../src/ui/app.ts";
import { findScoreNote } from "./scoreRibbon.ts";

const lead = { step: 4, pitch: 76, length: 1, velocity: 0.87 };
const songWithRepeat = () => {
  const song = createBlankSong();
  song.patterns = [createEmptyPattern(0)];
  song.patterns[0].notes[0] = [{ ...lead }];
  song.order = [0, 0];
  return song;
};
const code = (expected: string) => (e: unknown) => e instanceof EditError && e.code === expected;
const signal = () => new AbortController().signal;
const settle = async () => { for (let i = 0; i < 5; i++) await yieldEventLoop(); };
const position = { bar: 2, beat: 2, track: "lead" };

type Context = { songId: string; revision: number };
type Preview = { previewId: string; chordPlan?: { quality: string; root: number }[] };
const noteOp = (target: object, set: object, repeat = "occurrence") => ({ type: "edit_note", ...target, set, repeat });
const previewInput = (base: Context, ...operations: object[]) => ({ songId: base.songId, revision: base.revision, operations });
const testAudio = { canAudition: () => true, audition: (_pcm: Int16Array) => true };

it("stages a single note for one playback occurrence, asks approval, and makes one Undo", async (t) => {
  const song = songWithRepeat();
  const before = structuredClone(song);
  const controller = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => controller.dispose());
  const app = createTestApp({ ...controller.options, columns: 80, rows: 24 });
  const session = new EditorSession({ ...controller.mcp, ...testAudio });
  const run = (name: string, input: object) => session.run(parseTool(name, input), signal());
  const { songId, revision } = await run("get_song_context", {}) as Context;
  const base = { songId, revision };
  const isDirty = async () => (await run("get_song_context", {}) as { dirty: boolean }).dirty;
  assert.equal(await isDirty(), false);
  const preview = await run("preview_edit", previewInput(base, noteOp({ position }, { pitchMidi: 79, lengthSteps: 2 }))) as Preview;
  await assert.rejects(run("commit_edit", { previewId: preview.previewId }), code("AUDITION_REQUIRED"));
  await run("play_preview", { previewId: preview.previewId, version: "original" });
  await assert.rejects(run("commit_edit", { previewId: preview.previewId }), code("AUDITION_REQUIRED"));
  await run("play_preview", { previewId: preview.previewId, version: "proposed" });
  const other = await run("preview_edit", previewInput(base, noteOp({ position }, { pitchMidi: 80 }))) as Preview;
  await assert.rejects(run("commit_edit", { previewId: other.previewId }), code("AUDITION_REQUIRED"));
  assert.deepEqual(controller.state.song, before);
  assert.equal(controller.state.undo.canUndo, false);
  const declined = run("commit_edit", { previewId: preview.previewId });
  const denied = assert.rejects(declined, code("NOT_APPROVED"));
  assert.ok(app.find("MCP edit review"));
  app.press("enter"); // Decline is the safe default for a keyboard-only user.
  await denied;
  assert.equal(controller.state.song.patterns.length, 1);
  assert.equal(controller.isDirty(), false);

  const interrupted = assert.rejects(run("commit_edit", { previewId: preview.previewId }), code("NOT_APPROVED"));
  assert.ok(app.find("MCP edit review"));
  app.input("\x03"); // Ctrl+C belongs to the review dialog, not the editor or terminal.
  await interrupted;
  assert.equal(controller.state.dialog, null);
  assert.equal(controller.isDirty(), false);

  const accepted = run("commit_edit", { previewId: preview.previewId });
  assert.ok(app.find("Apply without saving"));
  app.press("down");
  app.press("enter");
  const result = await accepted as Context & { editId: string; saved: boolean };
  assert.equal(result.saved, false);
  assert.equal(controller.isDirty(), true);
  assert.equal(await isDirty(), true);
  assert.deepEqual(controller.state.song.order, [0, 1]);
  assert.deepEqual(controller.state.song.patterns[0].notes[0], [lead]);
  assert.deepEqual(controller.state.song.patterns[1].notes[0], [{ ...lead, pitch: 79, length: 2 }]);
  const undo = run("undo_edit", { songId: result.songId, revision: result.revision, editId: result.editId });
  const action = app.find("Undo without saving");
  assert.ok(action);
  app.click(action.x, action.y);
  await undo;
  assert.deepEqual(controller.state.song, before);
  assert.equal(await isDirty(), false);
  assert.equal(controller.state.undo.canUndo, false);
  assert.equal(controller.isDirty(), false);
});

it("rejects held notes, overlapping edits, and stale previews, including an intervening edit followed by Undo", async (t) => {
  const song = songWithRepeat();
  song.patterns[0].notes[0] = [{ ...lead, step: 0, length: 6 }, { ...lead, step: 8, length: 4 }];
  const controller = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => controller.dispose());
  const session = new EditorSession(controller.mcp);
  const run = (name: string, input: object) => session.run(parseTool(name, input), signal());
  const { songId, revision } = await run("get_song_context", {}) as Context;
  const base = { songId, revision };
  const ref = { noteRef: `r${revision}:2:0:0` };
  await assert.rejects(run("preview_edit", previewInput(base, noteOp({ position }, { pitchMidi: 77 }))), code("HELD_NOTE"));
  await assert.rejects(run("preview_edit", previewInput(base, noteOp(ref, { lengthSteps: 12 }))), code("NOTE_COLLISION"));
  const preview = await run("preview_edit", previewInput(base, noteOp(ref, { pitchMidi: 77 }))) as Preview;
  assert.equal(controller.state.undo.canUndo, false);
  controller.state.undo.push(song);
  controller.state.song.bpm += 4;
  controller.state.song = controller.state.undo.undo(controller.state.song)!;
  await assert.rejects(run("commit_edit", { previewId: preview.previewId }), code("REVISION_CONFLICT"));
  assert.equal(controller.state.dialog, null);
});

it("returns theory candidates and stages a prompt-derived bass/harmony plan without replacing lead or drums", async (t) => {
  const song = songWithRepeat();
  song.chip = "dsp";
  song.patterns.push(createEmptyPattern(1));
  song.order = [0, 1];
  song.patterns[0].notes[2] = [{ step: 0, pitch: 43, length: 2, velocity: 0.88 }];
  song.patterns[0].notes[3] = [{ step: 0, pitch: 0, length: 1, velocity: 1 }];
  const controller = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => controller.dispose());
  const heard: Int16Array[] = [];
  const session = new EditorSession({ ...controller.mcp, ready: () => true, approve: async () => true,
    canAudition: () => true, audition: pcm => { heard.push(pcm); return true; } });
  const run = (name: string, input: object) => session.run(parseTool(name, input), signal());
  const { songId, revision } = await run("get_song_context", {}) as Context;
  const range = { songId, revision, fromBar: 1, toBar: 2 };
  const analyzed = await run("analyze_harmony", range) as { bars: { uncertainty: string }[] };
  assert.equal(analyzed.bars[1].uncertainty, "no_evidence");
  const preview = await run("propose_accompaniment", { ...range, part: "both", cadence: "resolve", groove: "syncopated" }) as Preview;
  assert.deepEqual(preview.chordPlan?.map(({ root, quality }) => [root, quality]), [[7, "dominant7"], [0, "major"]]);
  await run("play_preview", { previewId: preview.previewId, version: "original" });
  await run("play_preview", { previewId: preview.previewId, version: "proposed" });
  assert.equal(heard[0].length, heard[1].length);
  assert.notDeepEqual(heard[0].subarray(0, 10_000), heard[1].subarray(0, 10_000));
  assert.equal(controller.isDirty(), false);
  await run("commit_edit", { previewId: preview.previewId });
  for (const [i, pattern] of controller.state.song.patterns.entries()) {
    assert.deepEqual(pattern.notes[0], song.patterns[i].notes[0]);
    assert.deepEqual(pattern.notes[3], song.patterns[i].notes[3]);
    assert.ok(pattern.notes[1].length > 0);
    assert.ok(pattern.notes[2].length > 0);
  }
  assert.deepEqual(controller.state.song.patterns[0].notes[2][0], song.patterns[0].notes[2][0]);
});

it("serves typed MCP tools over stdio without importing the editor or audio engine", { skip: process.platform === "win32", timeout: 10_000 }, async (t) => {
  const controller = createChip1App({ initialSong: songWithRepeat(), headlessAudio: true });
  const name = randomUUID().slice(0, 24);
  const close = await listenForMcp(name, { ...controller.mcp, ...testAudio, ready: () => true, approve: async () => true });
  const editorModules = ["audio/", "export/", "ui/", "cli.ts", "mcp/editor.ts", "mcp/listener.ts"]
    .map(module => new URL(`../src/${module}`, import.meta.url).href);
  const guard = `import { registerHooks } from "node:module";
    const forbidden = ${JSON.stringify(editorModules)};
    registerHooks({ resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      if (forbidden.some(prefix => resolved.url.startsWith(prefix))) {
        throw new Error("MCP bridge imported a forbidden module: " + resolved.url);
      }
      return resolved;
    } });`;
  const child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(guard)}`,
    "src/index.ts", "mcp", "--session", name], { stdio: ["pipe", "pipe", "pipe"] });
  const stdout = createInterface({ input: child.stdout });
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", chunk => { stderr += chunk; });
  child.once("close", code => {
    for (const { reject } of pending.values()) reject(new Error(`MCP bridge exited (${code}): ${stderr}`));
    pending.clear();
  });
  stdout.on("line", line => {
    const message = JSON.parse(line);
    pending.get(message.id)?.resolve(message);
    pending.delete(message.id);
  });
  t.after(() => { stdout.close(); child.kill(); close(); controller.dispose(); });
  let id = 0;
  const send = (method: string, params: object) => {
    const requestId = ++id;
    return new Promise<any>((resolve, reject) => {
      pending.set(requestId, { resolve, reject });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params }) + "\n");
    });
  };
  const call = async (tool: string, args: object) => (await send("tools/call", { name: tool, arguments: args })).result;
  const init = await send("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(init.result.serverInfo.name, "chip-1");
  const manifest = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(init.result.serverInfo.version, manifest.version);
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const listed = await send("tools/list", {});
  assert.deepEqual(listed.result.tools.map((tool: any) => tool.name).sort(), ["analyze_harmony", "commit_edit", "get_notes", "get_preview_details", "get_song_context", "play_preview", "preview_edit", "propose_accompaniment", "undo_edit"]);
  const ctx = (await call("get_song_context", {})).structuredContent;
  const p = (await call("preview_edit", previewInput(ctx, noteOp({ position }, { pitchMidi: 79 })))).structuredContent;
  assert.ok(p.previewId);
  assert.equal((await call("play_preview", { previewId: p.previewId, version: "proposed" })).isError, false);
  const result = await call("commit_edit", { previewId: p.previewId });
  assert.equal(result.isError, false);
  assert.equal(controller.state.song.patterns[1].notes[0][0].pitch, 79);
  child.stdin.end();
  const [exitCode] = await once(child, "exit");
  assert.equal(exitCode, 0);
});

it("cancels pending approval on socket disconnect and does not replace an existing named listener", { skip: process.platform === "win32", timeout: 5_000 }, async (t) => {
  const controller = createChip1App({ initialSong: songWithRepeat(), headlessAudio: true });
  const app = createTestApp({ ...controller.options, columns: 80, rows: 24 });
  const name = randomUUID().slice(0, 24);
  const close = await listenForMcp(name, { ...controller.mcp, ...testAudio });
  t.after(() => { close(); controller.dispose(); });
  await assert.rejects(listenForMcp(name, controller.mcp), code("SESSION_IN_USE"));
  const ctx = await callEditor(name, "get_song_context", {}, signal());
  assert.ok(ctx.ok);
  const { songId, revision } = ctx.data as Context;
  const p = await callEditor(name, "preview_edit", previewInput({ songId, revision }, noteOp({ position }, { pitchMidi: 80 })), signal());
  assert.ok(p.ok);
  const heard = await callEditor(name, "play_preview", { previewId: (p.data as Preview).previewId, version: "proposed" }, signal());
  assert.ok(heard.ok);
  const abort = new AbortController();
  const cancelled = assert.rejects(callEditor(name, "commit_edit", { previewId: (p.data as Preview).previewId }, abort.signal), code("CANCELLED"));
  await settle();
  assert.ok(app.find("MCP edit review"));
  abort.abort();
  await cancelled;
  await settle();
  assert.equal(controller.state.dialog, null);
  assert.equal(controller.isDirty(), false);
});

it("takes over a socket that an editor left behind when it was killed", { skip: process.platform === "win32", timeout: 10_000 }, async (t) => {
  const name = randomUUID().slice(0, 24);
  const address = endpoint(name, true);
  const killed = spawnSync(process.execPath, ["-e",
    `require("node:net").createServer().listen(${JSON.stringify(address)}, () => process.kill(process.pid, "SIGKILL"))`]);
  assert.equal(killed.signal, "SIGKILL");
  assert.ok(fs.lstatSync(address).isSocket(), "a killed listener leaves its socket file");
  const controller = createChip1App({ initialSong: songWithRepeat(), headlessAudio: true });
  const close = await listenForMcp(name, controller.mcp);
  t.after(() => { close(); controller.dispose(); });
  assert.ok((await callEditor(name, "get_song_context", {}, signal())).ok);
});

it("lets only one of two editors starting together take over an abandoned socket", { skip: process.platform === "win32", timeout: 10_000 }, async (t) => {
  const name = randomUUID().slice(0, 24);
  const address = endpoint(name, true);
  spawnSync(process.execPath, ["-e",
    `require("node:net").createServer().listen(${JSON.stringify(address)}, () => process.kill(process.pid, "SIGKILL"))`]);
  const controller = createChip1App({ initialSong: songWithRepeat(), headlessAudio: true });
  t.after(() => controller.dispose());
  const results = await Promise.allSettled([listenForMcp(name, controller.mcp), listenForMcp(name, controller.mcp)]);
  for (const result of results) if (result.status === "fulfilled") t.after(result.value);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = results.find((result) => result.status === "rejected");
  assert.ok(rejected && code("SESSION_IN_USE")(rejected.reason));
  assert.ok((await callEditor(name, "get_song_context", {}, signal())).ok);
  assert.equal(fs.existsSync(`${address}.lock`), false);
});

it("builds four Blank Canvas bars, proposes bass, and reviews and auditions a selected-note batch before one Undo", async (t) => {
  const song = createBlankSong();
  song.chip = "dsp";
  const saveDir = fs.mkdtempSync(path.join(os.tmpdir(), "chip1-mcp-review-"));
  t.after(() => fs.rmSync(saveDir, { recursive: true, force: true }));
  const controller = createChip1App({ initialSong: song, saveDir, headlessAudio: true });
  t.after(() => controller.dispose());
  const app = createTestApp({ ...controller.options, columns: 120, rows: 30 });
  const heard: Int16Array[] = [];
  const session = new EditorSession({ ...controller.mcp, canAudition: () => true, audition: pcm => { heard.push(pcm); return true; } });
  const run = (name: string, input: object) => session.run(parseTool(name, input), signal());
  const click = (text: string) => {
    const item = app.find(text);
    assert.ok(item, text);
    app.click(item.x, item.y);
  };
  const commit = (p: Preview) => run("commit_edit", { previewId: p.previewId });
  const context = async (): Promise<Context> => {
    const { songId, revision } = await run("get_song_context", {}) as Context;
    return { songId, revision };
  };
  const blank = await context();
  const arrange = await run("preview_edit", { ...previewInput(blank, { type: "append_empty_bars", count: 3 },
    { type: "replace_notes", bar: 1, track: "lead", notes: [{ ...lead, step: 0, length: 2, pitch: 72 }] },
    { type: "replace_notes", bar: 2, track: "lead", notes: [{ ...lead, step: 0, length: 2, pitch: 74 }] }),
    audition: { fromBar: 1, toBar: 4 } }) as Preview;
  assert.deepEqual(controller.state.song.order, [0]);
  await run("play_preview", { previewId: arrange.previewId, version: "original" });
  await run("play_preview", { previewId: arrange.previewId, version: "proposed" });
  assert.equal(heard[0].length, heard[1].length);
  assert.equal(heard[0].some(n => n !== 0), false);
  assert.equal(heard[1].some(n => n !== 0), true);
  const arranging = commit(arrange);
  assert.ok(app.find("ORDER before: P1"));
  assert.ok(app.find("ORDER after: P1 P2 P3 P4"));
  click("Apply without saving");
  await arranging;
  assert.equal(controller.state.song.patterns.length, 6, "reuse Blank Canvas's unused empty slots");
  assert.deepEqual(controller.state.song.order, [0, 1, 2, 3]);

  // No analyze_harmony call is required before proposing an accompaniment.
  const bass = await run("propose_accompaniment", { ...await context(), fromBar: 1, toBar: 4,
    part: "bass", groove: "pedal", cadence: "resolve" }) as Preview;
  await run("play_preview", { previewId: bass.previewId, version: "proposed" });
  const addingBass = commit(bass);
  click("Apply without saving");
  await addingBass;
  assert.ok(controller.state.song.order.every(slot => controller.state.song.patterns[slot].notes[2].length > 0));
  const beforeBatch = structuredClone(controller.state.song);

  const scoreNote = findScoreNote(app, "♪", "1");
  app.click(scoreNote.x, scoreNote.y);
  const ctx = await run("get_song_context", {}) as Context & { selectedNote: { noteRef: string; pitch: number } };
  assert.equal(ctx.selectedNote.pitch, 72);
  const batch = await run("preview_edit", previewInput(ctx,
    noteOp({ noteRef: ctx.selectedNote.noteRef }, { pitchMidi: 73 }),
    noteOp({ position: { bar: 2, beat: 1, track: "lead" } }, { lengthSteps: 3 }))) as Preview;
  const page = await run("get_preview_details", { previewId: batch.previewId, limit: 1 }) as { nextOffset: number; changes: unknown[] };
  assert.equal(page.nextOffset, 1);
  assert.deepEqual(page.changes, [{ bar: 1, track: "lead", before: beforeBatch.patterns[0].notes[0][0], after: { ...beforeBatch.patterns[0].notes[0][0], pitch: 73 } }]);
  const second = await run("get_preview_details", { previewId: batch.previewId, bar: 2 }) as { total: number; changes: unknown[] };
  assert.equal(second.total, 1);
  assert.deepEqual(second.changes, [{ bar: 2, track: "lead", before: beforeBatch.patterns[1].notes[0][0], after: { ...beforeBatch.patterns[1].notes[0][0], length: 3 } }]);
  await run("play_preview", { previewId: batch.previewId, version: "original" });
  await run("play_preview", { previewId: batch.previewId, version: "proposed" });
  assert.notDeepEqual(heard.at(-2), heard.at(-1));
  assert.deepEqual(controller.state.song, beforeBatch);
  const applying = commit(batch);
  assert.ok(app.find("C5 @1.0 ×2 v0.87 → C#5 @1.0 ×2 v0.87"));
  click("Bar 2 · 1 note change");
  assert.ok(app.find("D5 @1.0 ×2 v0.87 → D5 @1.0 ×3 v0.87"));
  click("Apply without saving");
  const applied = await applying as Context & { editId: string; saved: boolean };
  assert.equal(applied.saved, false);
  assert.equal(controller.state.song.patterns[0].notes[0][0].pitch, 73);
  assert.equal(controller.state.song.patterns[1].notes[0][0].length, 3);
  await assert.rejects(run("get_preview_details", { previewId: batch.previewId }), code("PREVIEW_NOT_FOUND"));
  const undo = run("undo_edit", { songId: applied.songId, revision: applied.revision, editId: applied.editId });
  click("Undo without saving");
  await undo;
  assert.deepEqual(controller.state.song, beforeBatch);
  assert.deepEqual(fs.readdirSync(saveDir), [], "MCP never auto-saves");
});

it("reports actual score selection, repeated candidates and optional hardware ranges without guessing an unscheduled target", async (t) => {
  const song = songWithRepeat();
  song.patterns[0].notes[0] = [{ ...lead, step: 0, pitch: 72, length: 2 }];
  song.patterns.push(createEmptyPattern(1));
  song.patterns[1].notes[0] = [{ ...song.patterns[0].notes[0][0] }];
  const controller = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => controller.dispose());
  const app = createTestApp({ ...controller.options, columns: 120, rows: 28 });
  const session = new EditorSession(controller.mcp);
  const context = (include?: string[]) => session.run(parseTool("get_song_context", include ? { include } : {}), signal());
  assert.equal((await context() as any).selectedNote, null);
  const selectNote = () => { const p = findScoreNote(app, "♪", "1"); app.click(p.x, p.y); };
  selectNote();
  const ctx = await context() as any;
  assert.equal(ctx.selectedNote.noteRef, null);
  assert.deepEqual(ctx.cursor.candidateBars, [1, 2]);
  assert.deepEqual(ctx.selectedNote.candidates, [1, 2].map(bar => ({ bar, noteRef: `r${ctx.revision}:${bar}:0:0` })));
  assert.equal(ctx.cursor.beat, 1);
  assert.equal(Object.hasOwn(ctx, "engines"), false);
  const { engines } = await context(["engines"]) as any;
  assert.equal(engines.length, CHIP_ENGINES.length);
  const nes = engines.find((c: any) => c.id === "nes");
  const [minMidi, maxMidi] = getChipPitchRange("nes", 2);
  assert.deepEqual(nes.pitchRanges.bass, { minMidi, maxMidi });
  assert.equal(typeof nes.license, "string");
  // Slot 2 exists and the visible note can be selected, but it has no playback bar.
  controller.state.activePattern = 1;
  app.frame.redraw();
  selectNote();
  const unscheduled = await context() as any;
  assert.equal(unscheduled.selectedNote.patternSlot, 2);
  assert.deepEqual(unscheduled.cursor.candidateBars, []);
  assert.deepEqual(unscheduled.selectedNote.candidates, []);
  assert.equal(unscheduled.selectedNote.noteRef, null);
});

it("paginates detailed changes across every repeated bar, and protects ORDER and pattern limits", async (t) => {
  const song = songWithRepeat();
  const controller = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => controller.dispose());
  const session = new EditorSession({ ...controller.mcp, ready: () => true, approve: async () => true });
  const run = (name: string, input: object) => session.run(parseTool(name, input), signal());
  const base = await run("get_song_context", {}) as Context;
  const p = await run("preview_edit", previewInput(base, { type: "repeat_bar", bar: 1, count: 38 },
    noteOp({ position }, { pitchMidi: 79 }, "all_repeats"))) as Preview;
  const all: number[] = [];
  let offset: number | null = 0;
  do {
    const page = await run("get_preview_details", { previewId: p.previewId, offset, limit: 7 }) as any;
    assert.equal(page.total, 40);
    assert.equal(page.order.before.length, 2);
    assert.equal(page.order.after.length, 40);
    all.push(...page.changes.map((n: any) => n.bar));
    offset = page.nextOffset;
  } while (offset !== null);
  assert.deepEqual(all, Array.from({ length: 40 }, (_, i) => i + 1));
  const later = await run("get_preview_details", { previewId: p.previewId, bar: 39 }) as any;
  assert.equal(later.affectedBars[0].afterOccurrences.length, 40);
  assert.equal(later.changes[0].before, null);
  assert.equal(later.changes[0].after.pitch, 79);
  await assert.rejects(run("preview_edit", previewInput(base, { type: "repeat_bar", bar: 1, count: MAX_ORDER_LENGTH - 1 })), code("ORDER_LIMIT"));
  assert.deepEqual(controller.state.song.order, [0, 0]);
  assert.equal(controller.state.undo.canUndo, false);

  song.patterns = Array.from({ length: MAX_PATTERNS }, (_, i) => {
    const p = createEmptyPattern(i);
    p.notes[0] = [{ ...lead }];
    return p;
  });
  const full = await run("get_song_context", {}) as Context;
  await assert.rejects(run("preview_edit", previewInput(full, { type: "append_empty_bars", count: 1 })), code("PATTERN_LIMIT"));
  await assert.rejects(run("get_preview_details", { previewId: p.previewId }), code("REVISION_CONFLICT"));
});

it("never lets prior lane replacement or a new revision retarget an older note reference", async (t) => {
  const song = songWithRepeat();
  const controller = createChip1App({ initialSong: song, headlessAudio: true });
  t.after(() => controller.dispose());
  const session = new EditorSession(controller.mcp);
  const run = (name: string, input: object) => session.run(parseTool(name, input), signal());
  const base = await run("get_song_context", {}) as Context;
  const ref = { noteRef: `r${base.revision}:2:0:0` };
  await assert.rejects(run("preview_edit", previewInput(base, { type: "replace_notes", bar: 2, track: "lead", notes: [{ ...lead, step: 0 }] },
    noteOp(ref, { pitchMidi: 84 }))), code("NOTE_REMOVED_IN_BATCH"));
  const staged = await run("preview_edit", previewInput(base, { type: "transpose_notes", bar: 2, track: "lead", semitones: -1 },
    noteOp(ref, { lengthSteps: 2 }))) as Preview;
  const detail = await run("get_preview_details", { previewId: staged.previewId }) as any;
  assert.deepEqual(detail.changes[0].after, { ...lead, pitch: 75, length: 2 });
  song.bpm += 1;
  const changed = await run("get_song_context", {}) as Context;
  await assert.rejects(run("preview_edit", previewInput(changed, noteOp(ref, { pitchMidi: 84 }))), code("REVISION_CONFLICT"));
  assert.deepEqual(song.order, [0, 0]);
});
