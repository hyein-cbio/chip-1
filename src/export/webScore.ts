import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { SAMPLE_RATE } from "../audio/synth.ts";
import { encodeWav, renderSongToPcmWithChip } from "../audio/wav.ts";
import { slugifyTitle, writeFileAtomic } from "../model/project.ts";
import type { Song } from "../model/types.ts";
import { buildQuantizedScore, type QuantizedScore } from "./scoreModel.ts";

const require = createRequire(import.meta.url);

let cachedVexFlowBundle: string | null = null;

function loadVexFlowBundle(): string {
  if (cachedVexFlowBundle !== null) return cachedVexFlowBundle;
  const bundlePath = require.resolve("vexflow/bravura");
  // Prevent accidental </script> sequence inside the inlined UMD bundle
  cachedVexFlowBundle = fs.readFileSync(bundlePath, "utf8").replace(/<\/(script)/gi, "<\\/$1");
  return cachedVexFlowBundle;
}

/** Downsamples interleaved 44.1kHz stereo Int16 PCM 2:1 to 22.05kHz for compact embedded HTML playback. */
function downsample2xStereo(pcm: Int16Array): Int16Array {
  const inFrames = Math.floor(pcm.length / 2);
  const outFrames = Math.floor(inFrames / 2);
  const out = new Int16Array(outFrames * 2);
  for (let i = 0; i < outFrames; i++) {
    const a = i * 4;
    out[i * 2] = Math.round((pcm[a] + pcm[a + 2]) * 0.5);
    out[i * 2 + 1] = Math.round((pcm[a + 1] + pcm[a + 3]) * 0.5);
  }
  return out;
}

function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function cspHash(scriptText: string): string {
  return `'sha256-${createHash("sha256").update(scriptText, "utf8").digest("base64")}'`;
}

function finiteOr(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export interface WebScoreHtmlOptions {
  /** Optional base64-encoded WAV audio data URI to embed for interactive playback */
  audioDataUri?: string | null;
  /** Default UI theme ("paper" or "neon") */
  defaultTheme?: "paper" | "neon";
  /** Default annotation mode under notes ("degree" | "pitch" | "none") */
  defaultAnnotations?: "degree" | "pitch" | "none";
}

/**
 * Generates a 100% self-contained, offline-capable HTML web sheet music page
 * rendered with VexFlow 5 + embedded Bravura music engraving font.
 */
export function buildWebScoreHtml(
  score: QuantizedScore,
  options: WebScoreHtmlOptions = {},
): string {
  const vexflowScript = `\n${loadVexFlowBundle()}\n`;
  const defaultTheme = options.defaultTheme === "neon" ? "neon" : "paper";
  const defaultAnn =
    options.defaultAnnotations === "pitch" || options.defaultAnnotations === "none"
      ? options.defaultAnnotations
      : "degree";
  const audioDataUri =
    options.audioDataUri && /^data:audio\/wav;base64,[A-Za-z0-9+/=]+$/.test(options.audioDataUri)
      ? options.audioDataUri
      : "";
  const titleEsc = escapeHtml(score.title);
  const fileSlug = slugifyTitle(String(score.title));
  const bpm = Math.round(finiteOr(score.bpm, 120));
  const totalBars = Math.max(0, Math.trunc(finiteOr(score.totalBars, 0)));
  const appScript = buildAppScript(score, fileSlug, audioDataUri, defaultTheme, defaultAnn);
  const csp = [
    "default-src 'none'",
    `script-src ${cspHash(vexflowScript)} ${cspHash(appScript)}`,
    "style-src 'unsafe-inline'",
    "font-src data:",
    "img-src data: blob:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  return `<!DOCTYPE html>
<html lang="ko" data-theme="${defaultTheme}">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${titleEsc} — CHIP-1 Web Score</title>
<style>
  :root {
    --bg-page: #ede7dc;
    --bg-sheet: #fbf8f2;
    --bg-bar: rgba(251, 248, 242, 0.92);
    --bg-pill: #efe9de;
    --bg-pill-active: #18181b;
    --fg-pill-active: #fbf8f2;
    --border: #dcd3c3;
    --ink: #18181b;
    --ink-muted: #645c52;
    --stave-line: #403a34;
    --accent: #0369a1;
    --playhead-fill: rgba(3, 105, 161, 0.11);
    --playhead-stroke: #0369a1;
    --shadow: 0 18px 50px rgba(24, 24, 27, 0.12), 0 2px 8px rgba(24, 24, 27, 0.06);
  }
  html[data-theme="neon"] {
    --bg-page: #060913;
    --bg-sheet: #0c1324;
    --bg-bar: rgba(12, 19, 36, 0.92);
    --bg-pill: #17223b;
    --bg-pill-active: #00f5d4;
    --fg-pill-active: #060913;
    --border: #253657;
    --ink: #f1f5f9;
    --ink-muted: #94a3b8;
    --stave-line: #496088;
    --accent: #00f5d4;
    --playhead-fill: rgba(0, 245, 212, 0.12);
    --playhead-stroke: #00f5d4;
    --shadow: 0 20px 60px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(56, 189, 248, 0.12);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0 16px 64px;
    background: var(--bg-page);
    color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "Pretendard", "Segoe UI", system-ui, sans-serif;
  }
  .toolbar {
    position: sticky;
    top: 0;
    z-index: 20;
    max-width: 1120px;
    margin: 0 auto 20px;
    padding: 12px 16px;
    background: var(--bg-bar);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border: 1px solid var(--border);
    border-top: none;
    border-radius: 0 0 14px 14px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 14px;
    box-shadow: 0 6px 24px rgba(0, 0, 0, 0.08);
  }
  .brand {
    font-family: ui-monospace, "SF Mono", Menlo, monospace;
    font-weight: 800;
    letter-spacing: 0.06em;
    color: var(--accent);
    font-size: 13px;
    margin-right: 4px;
  }
  .group {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .group-label {
    font-size: 11px;
    color: var(--ink-muted);
    margin-right: 2px;
    font-weight: 600;
  }
  .sep {
    width: 1px;
    height: 20px;
    background: var(--border);
  }
  button.pill {
    appearance: none;
    border: 1px solid var(--border);
    background: var(--bg-pill);
    color: var(--ink);
    padding: 5px 10px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    line-height: 1.2;
  }
  button.pill:hover {
    border-color: var(--accent);
  }
  button.pill:active {
    transform: scale(0.96);
  }
  button.pill.active {
    background: var(--bg-pill-active);
    color: var(--fg-pill-active);
    border-color: var(--bg-pill-active);
  }
  button.pill.ch-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  button.pill.ch-pill.active {
    background: var(--bg-pill);
    color: var(--ink);
    box-shadow: inset 0 0 0 1.5px var(--ch-accent, var(--accent));
    border-color: var(--ch-accent, var(--accent));
  }
  button.pill.ch-pill:not(.active) {
    opacity: 0.45;
  }
  .dot-swatch {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    display: inline-block;
  }
  .player-wrap {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .bar-badge {
    font-family: ui-monospace, "SF Mono", Menlo, monospace;
    font-size: 12px;
    font-weight: 700;
    color: var(--accent);
    min-width: 72px;
  }
  input[type="range"].seek {
    width: 110px;
    accent-color: var(--accent);
    cursor: pointer;
  }
  .sheet {
    max-width: 1120px;
    margin: 0 auto;
    background: var(--bg-sheet);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 42px 36px 48px;
    box-shadow: var(--shadow);
    overflow: hidden;
  }
  .sheet-header {
    text-align: center;
    margin-bottom: 26px;
    padding-bottom: 18px;
    border-bottom: 1px solid var(--border);
  }
  .sheet-title {
    margin: 0 0 8px;
    font-family: "Georgia", "Noto Serif KR", "Times New Roman", serif;
    font-size: clamp(24px, 3.5vw, 34px);
    font-weight: 700;
    letter-spacing: -0.01em;
  }
  .sheet-meta {
    display: flex;
    justify-content: center;
    flex-wrap: wrap;
    gap: 8px 18px;
    font-family: ui-monospace, "SF Mono", Menlo, monospace;
    font-size: 12.5px;
    color: var(--ink-muted);
  }
  .sheet-meta span strong {
    color: var(--ink);
  }
  #score-host {
    width: 100% !important;
    height: auto !important;
    overflow: hidden;
  }
  #score-host svg {
    display: block;
    margin: 0 auto;
    width: 100% !important;
    height: auto !important;
  }
  .bar-hit {
    cursor: pointer;
  }
  .bar-hit:hover {
    fill: var(--playhead-fill);
  }
  .sheet-footer {
    margin-top: 24px;
    padding-top: 14px;
    border-top: 1px solid var(--border);
    display: flex;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    font-size: 11.5px;
    color: var(--ink-muted);
    font-family: ui-monospace, "SF Mono", Menlo, monospace;
  }
  @media print {
    body { background: #fff !important; padding: 0 !important; color: #000 !important; }
    .toolbar { display: none !important; }
    .sheet {
      max-width: none !important;
      border: none !important;
      border-radius: 0 !important;
      box-shadow: none !important;
      padding: 12mm 8mm !important;
      background: #fff !important;
    }
    .playhead-rect { display: none !important; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <span class="brand">◆ CHIP-1 SCORE</span>
    ${
      audioDataUri
        ? `<div class="player-wrap">
      <button id="btn-play" class="pill active">▶ 재생</button>
      <input id="audio-seek" class="seek" type="range" min="0" max="1000" value="0" />
      <span id="bar-badge" class="bar-badge">Bar 1 / ${totalBars}</span>
    </div>
    <span class="sep"></span>`
        : ""
    }
    <div class="group">
      <span class="group-label">테마</span>
      <button class="pill" data-set-theme="paper">☀️ Paper</button>
      <button class="pill" data-set-theme="neon">🌙 Neon</button>
    </div>
    <span class="sep"></span>
    <div class="group">
      <span class="group-label">표기</span>
      <button class="pill" data-set-ann="degree">1-7 계이름</button>
      <button class="pill" data-set-ann="pitch">음이름</button>
      <button class="pill" data-set-ann="none">끄기</button>
    </div>
    <span class="sep"></span>
    <div class="group" id="ch-pills">
      <span class="group-label">파트</span>
    </div>
    <span class="sep"></span>
    <div class="group">
      <span class="group-label">마디/줄</span>
      <button class="pill" data-set-bpl="2">2</button>
      <button class="pill" data-set-bpl="3">3</button>
      <button class="pill" data-set-bpl="4">4</button>
    </div>
    <span class="sep"></span>
    <div class="group">
      <button id="btn-svg" class="pill">⬇ SVG</button>
      <button id="btn-print" class="pill">🖨 PDF/인쇄</button>
    </div>
  </div>

  <main class="sheet">
    <header class="sheet-header">
      <h1 class="sheet-title">${titleEsc}</h1>
      <div class="sheet-meta">
        <span>KEY: <strong>${escapeHtml(score.keyLabel)}</strong></span>
        <span>TEMPO: <strong>♩ = ${bpm} BPM</strong></span>
        <span>CHIP: <strong>${escapeHtml(score.chipName)}</strong></span>
        <span>BARS: <strong>${totalBars}</strong></span>
      </div>
    </header>
    <div id="score-host"></div>
    <footer class="sheet-footer">
      <span>Engraved with CHIP-1 + VexFlow (Bravura)</span>
      <span>${audioDataUri ? "마디를 클릭하면 해당 마디부터 바로 재생됩니다" : "Created with CHIP-1 Chiptune TUI DAW"}</span>
    </footer>
  </main>

<script>${vexflowScript}</script>
<script>${appScript}</script>
</body>
</html>
`;
}

function buildAppScript(
  score: QuantizedScore,
  fileSlug: string,
  audioDataUri: string,
  defaultTheme: "paper" | "neon",
  defaultAnn: "degree" | "pitch" | "none",
): string {
  return `
(function () {
  const SCORE = ${jsonForScript(score)};
  const FILE_SLUG = ${jsonForScript(fileSlug)};
  const AUDIO_DATA_URI = ${jsonForScript(audioDataUri)};
  const VF = window.VexFlow;

  const ui = {
    theme: ${jsonForScript(defaultTheme)},
    ann: ${jsonForScript(defaultAnn)},
    barsPerLine: SCORE.totalBars <= 2 ? SCORE.totalBars : SCORE.totalBars === 6 ? 3 : 4,
    visibleChannels: SCORE.channels.map((c) => c.hasNotes),
    activeBar: -1,
  };
  if (!ui.visibleChannels.some(Boolean)) {
    ui.visibleChannels[0] = true;
  }

  let barBoxes = []; // [{ barIndex, x, y, width, height }]
  let playheadRect = null;

  const host = document.getElementById("score-host");
  const chPills = document.getElementById("ch-pills");
  const playBtn = document.getElementById("btn-play");
  const seekEl = document.getElementById("audio-seek");
  const barBadge = document.getElementById("bar-badge");

  // Sample-accurate Web Audio API player (fixes Safari/Chrome data-URI seek issues!)
  const player = (() => {
    if (!AUDIO_DATA_URI) return null;
    let ctx = null;
    let bufferPromise = null;
    let buffer = null;
    let source = null;
    let playing = false;
    let startCtxTime = 0;
    let pauseOffset = 0;
    let rafId = 0;
    let playGen = 0;

    function decodeBase64Wav(uri) {
      const b64 = uri.slice(uri.indexOf(",") + 1);
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return bytes.buffer;
    }

    function ensureContext() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        ctx = new AC();
      }
      if (ctx.state === "suspended") {
        // Must kick off resume synchronously inside the user gesture for Safari/WebKit!
        void ctx.resume();
      }
      return ctx;
    }

    async function ensureBuffer() {
      if (buffer) return buffer;
      const ac = ensureContext();
      if (!bufferPromise) {
        const arrBuf = decodeBase64Wav(AUDIO_DATA_URI);
        bufferPromise = new Promise((resolve, reject) => {
          const maybePromise = ac.decodeAudioData(
            arrBuf,
            (decoded) => {
              buffer = decoded;
              resolve(decoded);
            },
            (err) => reject(err),
          );
          if (maybePromise && typeof maybePromise.then === "function") {
            maybePromise.then((decoded) => {
              buffer = decoded;
              resolve(decoded);
            }, reject);
          }
        });
      }
      return bufferPromise;
    }

    function stopNode() {
      if (source) {
        try { source.onended = null; source.stop(); } catch {}
        try { source.disconnect(); } catch {}
        source = null;
      }
    }

    function currentTime() {
      const dur = buffer ? buffer.duration : SCORE.totalBars * SCORE.barDurationSec;
      if (playing && ctx) {
        return Math.max(0, Math.min(dur, ctx.currentTime - startCtxTime));
      }
      return Math.max(0, Math.min(dur, pauseOffset));
    }

    function syncUi() {
      const dur = buffer ? buffer.duration : SCORE.totalBars * SCORE.barDurationSec;
      const t = currentTime();
      if (seekEl && dur > 0) {
        seekEl.value = String(Math.round((t / dur) * 1000));
      }
      if (playing) {
        const curBar = Math.min(
          SCORE.totalBars - 1,
          Math.floor(t / Math.max(0.05, SCORE.barDurationSec)),
        );
        if (curBar !== ui.activeBar) updatePlayhead(curBar);
        rafId = requestAnimationFrame(syncUi);
      }
    }

    async function playFrom(sec) {
      const gen = ++playGen;
      const ac = ensureContext();
      const buf = await ensureBuffer();
      if (gen !== playGen) return;
      if (ac.state === "suspended") {
        await ac.resume();
      }
      if (gen !== playGen) return;

      stopNode();
      const offset = Math.max(0, Math.min(Math.max(0, buf.duration - 0.02), sec));
      const node = ctx.createBufferSource();
      node.buffer = buf;
      node.connect(ctx.destination);
      node.onended = () => {
        if (source !== node) return;
        playing = false;
        source = null;
        pauseOffset = 0;
        cancelAnimationFrame(rafId);
        if (playBtn) playBtn.textContent = "▶ 재생";
        if (seekEl) seekEl.value = "0";
        updatePlayhead(-1);
      };
      source = node;
      startCtxTime = ctx.currentTime - offset;
      pauseOffset = offset;
      playing = true;
      node.start(0, offset);

      if (playBtn) playBtn.textContent = "⏸ 일시정지";
      const curBar = Math.min(
        SCORE.totalBars - 1,
        Math.floor(offset / Math.max(0.05, SCORE.barDurationSec)),
      );
      updatePlayhead(curBar);
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(syncUi);
    }

    function pause() {
      playGen++;
      if (!playing) return;
      pauseOffset = currentTime();
      stopNode();
      playing = false;
      cancelAnimationFrame(rafId);
      if (playBtn) playBtn.textContent = "▶ 재생";
    }

    function toggle() {
      if (playing) {
        pause();
      } else {
        void playFrom(pauseOffset);
      }
    }

    function seekRatio(ratio) {
      const dur = buffer ? buffer.duration : SCORE.totalBars * SCORE.barDurationSec;
      const t = Math.max(0, Math.min(dur, ratio * dur));
      pauseOffset = t;
      const curBar = Math.min(
        SCORE.totalBars - 1,
        Math.floor(t / Math.max(0.05, SCORE.barDurationSec)),
      );
      updatePlayhead(curBar);
      if (playing) {
        void playFrom(t);
      }
    }

    return { playFrom, pause, toggle, seekRatio, isPlaying: () => playing, currentTime };
  })();

  function getPalette() {
    const isNeon = ui.theme === "neon";
    return {
      ink: isNeon ? "#e2e8f0" : "#18181b",
      muted: isNeon ? "#94a3b8" : "#645c52",
      stave: isNeon ? "#496088" : "#4a433c",
      playFill: isNeon ? "rgba(0, 245, 212, 0.12)" : "rgba(3, 105, 161, 0.11)",
      playStroke: isNeon ? "#00f5d4" : "#0369a1",
      chColor: (chMeta) => (isNeon ? chMeta.colorDark : chMeta.colorLight),
    };
  }

  function syncToolbar() {
    document.documentElement.setAttribute("data-theme", ui.theme);
    document.querySelectorAll("[data-set-theme]").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-set-theme") === ui.theme);
    });
    document.querySelectorAll("[data-set-ann]").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-set-ann") === ui.ann);
    });
    document.querySelectorAll("[data-set-bpl]").forEach((b) => {
      b.classList.toggle("active", Number(b.getAttribute("data-set-bpl")) === ui.barsPerLine);
    });

    const pal = getPalette();
    chPills.querySelectorAll("button.ch-pill").forEach((b) => {
      const id = Number(b.getAttribute("data-ch"));
      const on = ui.visibleChannels[id];
      const color = pal.chColor(SCORE.channels[id]);
      b.classList.toggle("active", on);
      b.style.setProperty("--ch-accent", color);
      const sw = b.querySelector(".dot-swatch");
      if (sw) sw.style.background = color;
    });
  }

  function buildChannelPills() {
    for (const ch of SCORE.channels) {
      const btn = document.createElement("button");
      btn.className = "pill ch-pill";
      btn.setAttribute("data-ch", String(ch.id));
      const swatch = document.createElement("span");
      swatch.className = "dot-swatch";
      btn.append(swatch, document.createTextNode(String(ch.name)));
      btn.addEventListener("click", () => {
        const next = ui.visibleChannels.slice();
        next[ch.id] = !next[ch.id];
        if (!next.some(Boolean)) return; // always keep at least 1 channel visible
        ui.visibleChannels = next;
        syncToolbar();
        renderScore();
      });
      chPills.appendChild(btn);
    }
  }

  function renderScore() {
    host.innerHTML = "";
    barBoxes = [];
    playheadRect = null;

    const pal = getPalette();
    const activeChannels = SCORE.channels.filter((c) => ui.visibleChannels[c.id]);
    const numStaves = activeChannels.length;
    const bpl = ui.barsPerLine;
    const totalBars = SCORE.measures.length;
    const numSystems = Math.ceil(totalBars / bpl);

    const baseContainerW = Math.max(880, Math.min(1080, host.clientWidth || 1040));
    const leftPad = 86;
    const rightPad = 24;
    const topPad = 24;
    const staveSpacing = ui.ann === "none" ? 96 : 118;
    const systemGap = 46;
    const systemH = numStaves * staveSpacing + systemGap;
    const svgH = topPad + numSystems * systemH + 20;

    // Pass 1: Pre-build every bar's VexFlow voices & measure exact minimum width per bar
    // so dense 16th-note bars NEVER overflow across a barline!
    const keyWidthEst =
      SCORE.vexKey && SCORE.vexKey !== "C"
        ? 16 + Math.min(7, Math.max(1, SCORE.vexKey.length === 2 ? 3 : 2)) * 12
        : 0;

    const preparedBars = [];
    for (let b = 0; b < totalBars; b++) {
      const measure = SCORE.measures[b];
      const isFirstInSys = b % bpl === 0;
      const isLastBar = b === totalBars - 1;
      const prefixW = isFirstInSys ? 42 + keyWidthEst + (b === 0 ? 32 : 0) : 16;
      const rightBarPad = isLastBar ? 34 : 26;

      const chData = [];
      const barVoices = [];

      for (let sIdx = 0; sIdx < numStaves; sIdx++) {
        const chMeta = activeChannels[sIdx];
        const chColor = pal.chColor(chMeta);
        const events = measure.channels[chMeta.id];
        const vfNotes = [];

        for (let i = 0; i < events.length; i++) {
          const ev = events[i];
          const isRest = ev.kind === "rest";
          const dur = isRest ? ev.duration + "r" : ev.duration;
          const sn = new VF.StaveNote({
            keys: ev.keys,
            duration: dur,
            clef: chMeta.clef,
            autoStem: chMeta.clef !== "percussion",
          });
          if (ev.dots > 0) VF.Dot.buildAndAttach([sn], { all: true });
          if (isRest) {
            sn.setStyle({ fillStyle: pal.muted, strokeStyle: pal.muted });
          } else {
            sn.setStyle({ fillStyle: chColor, strokeStyle: chColor });
          }
          if (!isRest && chMeta.clef !== "percussion" && ui.ann !== "none") {
            const label = ui.ann === "degree" ? ev.degreeLabel : ev.pitchLabel;
            if (label) {
              const ann = new VF.Annotation(label)
                .setVerticalJustification(VF.Annotation.VerticalJustify.BOTTOM)
                .setFont("ui-monospace, SF Mono, Menlo, monospace", 10.5, "bold");
              ann.setStyle({ fillStyle: pal.ink });
              sn.addModifier(ann, 0);
            }
          }
          vfNotes.push(sn);
        }

        const voice = new VF.Voice({ numBeats: 4, beatValue: 4 });
        voice.setStrict(false);
        voice.addTickables(vfNotes);
        if (chMeta.clef !== "percussion") {
          VF.Accidental.applyAccidentals([voice], SCORE.vexKey);
        }

        const beams = VF.Beam.generateBeams(vfNotes, {
          beamRests: false,
          maintainStemDirections: false,
        });
        for (const bm of beams) {
          bm.setStyle({ fillStyle: chColor, strokeStyle: chColor });
        }

        barVoices.push(voice);
        chData.push({ chMeta, chColor, events, vfNotes, voice, beams });
      }

      const preFmt = new VF.Formatter();
      for (const v of barVoices) preFmt.joinVoices([v]);
      const minNoteW = Math.ceil(preFmt.preCalculateMinTotalWidth(barVoices)) + 16;
      const minBarW = Math.max(150, prefixW + minNoteW + rightBarPad);
      preparedBars.push({
        b,
        measure,
        isFirstInSys,
        isLastBar,
        prefixW,
        rightBarPad,
        minNoteW,
        minBarW,
        chData,
        barVoices,
      });
    }

    // Compute widest required system width so dense bars expand SVG viewBox cleanly
    let containerW = baseContainerW;
    for (let sys = 0; sys < numSystems; sys++) {
      const startBar = sys * bpl;
      const endBar = Math.min(totalBars, startBar + bpl);
      let sumMin = 0;
      for (let b = startBar; b < endBar; b++) sumMin += preparedBars[b].minBarW;
      const neededW = leftPad + rightPad + sumMin;
      if (neededW > containerW) containerW = neededW;
    }

    const renderer = new VF.Renderer(host, VF.Renderer.Backends.SVG);
    renderer.resize(containerW, svgH);
    // VexFlow sets inline pixel width/height on BOTH #score-host and <svg>; reset so it fits 100% responsively!
    host.style.width = "100%";
    host.style.height = "auto";
    const ctx = renderer.getContext();
    const svg = host.querySelector("svg");
    if (svg) {
      svg.setAttribute("viewBox", "0 0 " + containerW + " " + svgH);
      svg.removeAttribute("width");
      svg.removeAttribute("height");
      svg.style.width = "100%";
      svg.style.height = "auto";
    }

    const usableW = containerW - leftPad - rightPad;

    // Pass 2: Draw each system with proportional bar widths >= minBarW
    const prevBarTail = new Map();

    for (let sys = 0; sys < numSystems; sys++) {
      const startBar = sys * bpl;
      const endBar = Math.min(totalBars, startBar + bpl);
      const sysY = topPad + sys * systemH;

      let sumMin = 0;
      for (let b = startBar; b < endBar; b++) sumMin += preparedBars[b].minBarW;
      const extraSpace = Math.max(0, usableW - sumMin);
      const barsInSys = endBar - startBar;

      // Left margin channel labels
      for (let sIdx = 0; sIdx < numStaves; sIdx++) {
        const chMeta = activeChannels[sIdx];
        const y = sysY + sIdx * staveSpacing;
        ctx.save();
        ctx.setFont("ui-monospace, SF Mono, Menlo, monospace", 11, "bold");
        ctx.setFillStyle(pal.chColor(chMeta));
        ctx.fillText(chMeta.name.slice(0, 7), 8, y + 46);
        ctx.restore();
      }

      const firstStavesInSys = [];
      const lastStavesInSys = [];
      let curX = leftPad;

      for (let b = startBar; b < endBar; b++) {
        const pb = preparedBars[b];
        const { measure, isFirstInSys, isLastBar, chData, barVoices, rightBarPad } = pb;
        const isLastInSys = b === endBar - 1;
        const barW = Math.floor(pb.minBarW + extraSpace / barsInSys);

        barBoxes.push({
          barIndex: b,
          x: curX,
          y: sysY - 6,
          width: barW,
          height: numStaves * staveSpacing - 16,
        });

        // Measure number & pattern ID tag above top staff
        ctx.save();
        ctx.setFont("ui-monospace, SF Mono, Menlo, monospace", 10.5, "bold");
        ctx.setFillStyle(pal.muted);
        const tag = String(b + 1) + (measure.patternId ? " · " + measure.patternId : "");
        ctx.fillText(tag, curX + (isFirstInSys ? 4 : 6), sysY + 6);
        ctx.restore();

        const barStaves = [];
        const barTies = [];
        let maxStartOffset = 0;

        for (let sIdx = 0; sIdx < numStaves; sIdx++) {
          const { chMeta, chColor, events, vfNotes } = chData[sIdx];
          const y = sysY + sIdx * staveSpacing;
          const stave = new VF.Stave(curX, y, barW);
          stave.setStyle({ strokeStyle: pal.stave, fillStyle: pal.ink });

          if (isFirstInSys) {
            stave.addClef(chMeta.clef);
            if (chMeta.clef !== "percussion" && SCORE.vexKey && SCORE.vexKey !== "C") {
              stave.addKeySignature(SCORE.vexKey);
            }
            if (b === 0) {
              stave.addTimeSignature("4/4");
            }
          }
          if (isLastBar) {
            stave.setEndBarType(VF.BarlineType.END);
          }

          ctx.save();
          ctx.setFillStyle(pal.ink);
          ctx.setStrokeStyle(pal.stave);
          stave.setContext(ctx).draw();
          ctx.restore();

          if (isFirstInSys) firstStavesInSys.push(stave);
          if (isLastInSys) lastStavesInSys.push(stave);
          barStaves.push(stave);

          const startOffset = stave.getNoteStartX() - curX;
          if (startOffset > maxStartOffset) maxStartOffset = startOffset;

          // Intra-bar ties + cross-barline ties
          const ties = [];
          for (let i = 0; i < events.length; i++) {
            const ev = events[i];
            if (ev.kind !== "note") continue;
            if (ev.tieToNext && i + 1 < events.length && events[i + 1].kind === "note") {
              const idxs = ev.keys.map((_, k) => k);
              const t = new VF.StaveTie({
                firstNote: vfNotes[i],
                lastNote: vfNotes[i + 1],
                firstIndexes: idxs,
                lastIndexes: idxs,
              });
              t.setStyle({ fillStyle: chColor, strokeStyle: chColor });
              ties.push(t);
            }
            if (i === 0 && ev.tieFromPrev) {
              const prevTail = prevBarTail.get(chMeta.id);
              const idxs = ev.keys.map((_, k) => k);
              const t = new VF.StaveTie({
                firstNote: prevTail && prevTail.sys === sys ? prevTail.note : null,
                lastNote: vfNotes[0],
                firstIndexes: idxs,
                lastIndexes: idxs,
              });
              t.setStyle({ fillStyle: chColor, strokeStyle: chColor });
              ties.push(t);
            }
          }

          const lastEv = events[events.length - 1];
          if (lastEv && lastEv.kind === "note" && lastEv.tieToNext) {
            prevBarTail.set(chMeta.id, { note: vfNotes[vfNotes.length - 1], sys });
          } else {
            prevBarTail.delete(chMeta.id);
          }

          barTies.push(ties);
        }

        // Align all active staves in this measure vertically by beat with guaranteed fit!
        const formatWidth = Math.max(pb.minNoteW, barW - maxStartOffset - rightBarPad);
        for (const st of barStaves) {
          st.setNoteStartX(curX + maxStartOffset);
        }
        const formatter = new VF.Formatter();
        for (const v of barVoices) formatter.joinVoices([v]);
        formatter.format(barVoices, formatWidth, { alignRests: true });

        for (let sIdx = 0; sIdx < numStaves; sIdx++) {
          const { chColor, voice, beams } = chData[sIdx];
          ctx.save();
          ctx.setFillStyle(chColor);
          ctx.setStrokeStyle(chColor);
          voice.draw(ctx, barStaves[sIdx]);
          for (const bm of beams) bm.setContext(ctx).draw();
          for (const tie of barTies[sIdx]) tie.setContext(ctx).draw();
          ctx.restore();
        }

        curX += barW;
      }

      // Connect multi-stave systems with left bracket + left/right barline connectors
      if (numStaves > 1 && firstStavesInSys.length >= 2) {
        const topL = firstStavesInSys[0];
        const botL = firstStavesInSys[firstStavesInSys.length - 1];
        const topR = lastStavesInSys[0];
        const botR = lastStavesInSys[lastStavesInSys.length - 1];
        ctx.save();
        ctx.setFillStyle(pal.stave);
        ctx.setStrokeStyle(pal.stave);
        new VF.StaveConnector(topL, botL).setType(VF.StaveConnector.type.BRACKET).setContext(ctx).draw();
        new VF.StaveConnector(topL, botL).setType(VF.StaveConnector.type.SINGLE_LEFT).setContext(ctx).draw();
        new VF.StaveConnector(topR, botR).setType(VF.StaveConnector.type.SINGLE_RIGHT).setContext(ctx).draw();
        ctx.restore();
      }
    }

    // Layer 1 (BACK): translucent active playhead highlight behind the notes
    // Layer 2 (FRONT): transparent clickable bar hit rects ON TOP of notes so clicking anywhere in a bar works!
    if (svg) {
      const svgNS = "http://www.w3.org/2000/svg";
      const playheadGroup = document.createElementNS(svgNS, "g");
      playheadGroup.setAttribute("class", "playhead-layer");

      playheadRect = document.createElementNS(svgNS, "rect");
      playheadRect.setAttribute("class", "playhead-rect");
      playheadRect.setAttribute("rx", "8");
      playheadRect.setAttribute("fill", pal.playFill);
      playheadRect.setAttribute("stroke", pal.playStroke);
      playheadRect.setAttribute("stroke-width", "1.5");
      playheadRect.setAttribute("visibility", "hidden");
      playheadGroup.appendChild(playheadRect);
      svg.insertBefore(playheadGroup, svg.firstChild);

      const hitGroup = document.createElementNS(svgNS, "g");
      hitGroup.setAttribute("class", "bar-hit-layer");
      for (const box of barBoxes) {
        const hit = document.createElementNS(svgNS, "rect");
        hit.setAttribute("class", "bar-hit");
        hit.setAttribute("data-bar", String(box.barIndex));
        hit.setAttribute("x", String(box.x));
        hit.setAttribute("y", String(box.y));
        hit.setAttribute("width", String(box.width));
        hit.setAttribute("height", String(box.height));
        hit.setAttribute("rx", "6");
        hit.setAttribute("fill", "transparent");
        hit.setAttribute("stroke", "none");
        hit.setAttribute("pointer-events", "all");
        hit.addEventListener("click", () => {
          if (!player) return;
          void player.playFrom(box.barIndex * SCORE.barDurationSec);
        });
        hitGroup.appendChild(hit);
      }
      svg.appendChild(hitGroup);

      if (ui.activeBar >= 0) updatePlayhead(ui.activeBar);
    }
  }

  function updatePlayhead(barIdx) {
    ui.activeBar = barIdx;
    if (barBadge) {
      const shown = barIdx >= 0 ? Math.min(SCORE.totalBars, barIdx + 1) : 1;
      barBadge.textContent = "Bar " + shown + " / " + SCORE.totalBars;
    }
    if (!playheadRect) return;
    if (barIdx < 0 || barIdx >= barBoxes.length) {
      playheadRect.setAttribute("visibility", "hidden");
      return;
    }
    const box = barBoxes[barIdx];
    playheadRect.setAttribute("x", String(box.x + 1));
    playheadRect.setAttribute("y", String(box.y));
    playheadRect.setAttribute("width", String(box.width - 2));
    playheadRect.setAttribute("height", String(box.height));
    playheadRect.setAttribute("visibility", "visible");
  }

  // Wire toolbar controls
  document.querySelectorAll("[data-set-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ui.theme = btn.getAttribute("data-set-theme");
      syncToolbar();
      renderScore();
    });
  });

  document.querySelectorAll("[data-set-ann]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ui.ann = btn.getAttribute("data-set-ann");
      syncToolbar();
      renderScore();
    });
  });

  document.querySelectorAll("[data-set-bpl]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ui.barsPerLine = Number(btn.getAttribute("data-set-bpl"));
      syncToolbar();
      renderScore();
    });
  });

  document.getElementById("btn-svg")?.addEventListener("click", () => {
    const svg = host.querySelector("svg");
    if (!svg) return;
    const clone = svg.cloneNode(true);
    clone.querySelectorAll(".playhead-layer, .bar-hit-layer").forEach((el) => el.remove());
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg-sheet").trim() || "#fbf8f2";
    const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    bgRect.setAttribute("width", "100%");
    bgRect.setAttribute("height", "100%");
    bgRect.setAttribute("fill", bg);
    clone.insertBefore(bgRect, clone.firstChild);
    const data = new XMLSerializer().serializeToString(clone);
    const blob = new Blob([data], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = FILE_SLUG + ".svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  document.getElementById("btn-print")?.addEventListener("click", () => window.print());

  // Wire embedded real-chip Web Audio player controls
  if (player && playBtn && seekEl) {
    playBtn.addEventListener("click", () => player.toggle());
    seekEl.addEventListener("input", () => {
      player.seekRatio(Number(seekEl.value) / 1000);
    });
  }

  buildChannelPills();
  syncToolbar();

  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderScore, 120);
  });

  // Wait for embedded Bravura & Academico music fonts before engraving
  const ready = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
  ready.then(renderScore);
})();
`;
}

export interface ExportWebScoreOptions {
  outputPath?: string;
  dir?: string;
  embedAudio?: boolean;
  defaultTheme?: "paper" | "neon";
  defaultAnnotations?: "degree" | "pitch" | "none";
}

export interface ExportWebScoreResult {
  filePath: string;
  bytes: number;
  bars: number;
  hasEmbeddedAudio: boolean;
  replaced: boolean;
}

/**
 * Exports a CHIP-1 Song as a standalone interactive VexFlow HTML Web Score
 * (optionally embedding real WASM-rendered chip audio for live playback!).
 */
export async function exportSongToWebScore(
  song: Song,
  options: ExportWebScoreOptions = {},
): Promise<ExportWebScoreResult> {
  const score = buildQuantizedScore(song);
  let audioDataUri: string | null = null;

  if (options.embedAudio !== false) {
    const pcm44 = await renderSongToPcmWithChip(song, { mode: "song" });
    const pcm22 = downsample2xStereo(pcm44);
    const wavBuf = encodeWav(pcm22, Math.floor(SAMPLE_RATE / 2), 2);
    audioDataUri = `data:audio/wav;base64,${wavBuf.toString("base64")}`;
  }

  const html = buildWebScoreHtml(score, {
    audioDataUri,
    defaultTheme: options.defaultTheme ?? "paper",
    defaultAnnotations: options.defaultAnnotations ?? "degree",
  });

  const slug = slugifyTitle(score.title);
  const outDir = options.dir ?? path.resolve(process.cwd(), "exports");
  const filePath = options.outputPath
    ? path.resolve(options.outputPath)
    : path.join(outDir, `${slug}.score.html`);

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const replaced = fs.existsSync(filePath);
  writeFileAtomic(filePath, html);

  return {
    filePath,
    bytes: Buffer.byteLength(html, "utf8"),
    bars: score.totalBars,
    hasEmbeddedAudio: audioDataUri !== null,
    replaced,
  };
}
