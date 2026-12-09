import fs from "node:fs";
import path from "node:path";
import { slugifyTitle, writeFileAtomic } from "../model/project.ts";
import { cloneSong, type Song } from "../model/types.ts";
import { ChipSynth, type PlayMode, SAMPLE_RATE } from "./synth.ts";

export interface ExportWavOptions {
  mode?: PlayMode;
  patternIndex?: number;
  loops?: number;
  outputPath?: string;
  dir?: string;
}

const RENDER_BLOCK_FRAMES = 1024;
// One 128-bar pass at the minimum song tempo (60 BPM) takes 512 seconds.
// Keep a memory bound for programmatic multi-loop exports, but never truncate a pass.
const MAX_RENDER_SECONDS = 9 * 60;
const TAIL_SECONDS = 0.35;
const RENDER_SLICE_MS = 8;

function prepareRender(
  synth: ChipSynth,
  mode: PlayMode,
  patternIndex: number | undefined,
  loops: number,
) {
  synth.setPlayMode(mode);
  if (patternIndex !== undefined) synth.setActivePattern(patternIndex);

  const songFrames = synth.getCycleFrameCount() * loops;
  if (!Number.isSafeInteger(loops) || loops < 1 || !Number.isSafeInteger(songFrames) ||
      songFrames < 1 || songFrames > SAMPLE_RATE * MAX_RENDER_SECONDS) {
    throw new RangeError("Audio export exceeds the 9-minute render limit or has an invalid loop count");
  }
  const totalFrames = songFrames + Math.ceil(SAMPLE_RATE * TAIL_SECONDS);
  const pcm = new Int16Array(totalFrames * 2);

  function* renderBlocks(): Generator<void> {
    synth.start(true);
    for (let offset = 0; offset < songFrames;) {
      const end = Math.min(songFrames, offset + RENDER_BLOCK_FRAMES);
      synth.renderBlock(pcm.subarray(offset * 2, end * 2), end - offset, end === songFrames);
      offset = end;
      yield;
    }
    synth.stop(false);
    for (let offset = songFrames; offset < totalFrames;) {
      const end = Math.min(totalFrames, offset + RENDER_BLOCK_FRAMES);
      synth.renderBlock(pcm.subarray(offset * 2, end * 2), end - offset, false);
      offset = end;
      yield;
    }
  }

  return { pcm, renderBlocks };
}

function renderSynthLoop(
  synth: ChipSynth,
  mode: PlayMode,
  patternIndex: number | undefined,
  loops: number,
): Int16Array {
  const { pcm, renderBlocks } = prepareRender(synth, mode, patternIndex, loops);
  for (const _ of renderBlocks()) { /* Render synchronously. */ }
  return pcm;
}

async function renderSynthLoopAsync(
  synth: ChipSynth,
  mode: PlayMode,
  patternIndex: number | undefined,
  loops: number,
  signal?: AbortSignal,
): Promise<Int16Array> {
  signal?.throwIfAborted();
  const { pcm, renderBlocks } = prepareRender(synth, mode, patternIndex, loops);
  let sliceStart = performance.now();
  for (const _ of renderBlocks()) {
    signal?.throwIfAborted();
    if (performance.now() - sliceStart >= RENDER_SLICE_MS) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      signal?.throwIfAborted();
      sliceStart = performance.now();
    }
  }
  return pcm;
}

/** Synchronous PCM renderer using built-in DSP (fast fallback). */
export function renderSongToPcm(
  song: Song,
  options: { mode?: PlayMode; patternIndex?: number; loops?: number } = {},
): Int16Array {
  const synth = new ChipSynth(cloneSong(song));
  try {
    return renderSynthLoop(
      synth,
      options.mode ?? "song",
      options.patternIndex,
      Math.max(1, options.loops ?? 1),
    );
  } finally {
    synth.dispose();
  }
}

/** Async PCM renderer using the song's selected sound engine. */
export async function renderSongToPcmWithChip(
  song: Song,
  options: { mode?: PlayMode; patternIndex?: number; loops?: number; signal?: AbortSignal; timelineStartBar?: number } = {},
): Promise<Int16Array> {
  options.signal?.throwIfAborted();
  const copy = cloneSong(song);
  const synth = new ChipSynth(copy, options.timelineStartBar);
  try {
    await synth.setChipEngine(copy.chip ?? "nes");
    return await renderSynthLoopAsync(
      synth,
      options.mode ?? "song",
      options.patternIndex,
      Math.max(1, options.loops ?? 1),
      options.signal,
    );
  } finally {
    synth.dispose();
  }
}

export function encodeWav(pcm: Int16Array, sampleRate = SAMPLE_RATE, channels = 2): Buffer {
  const dataBytes = pcm.byteLength;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataBytes, 40);

  const body = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  return Buffer.concat([header, body]);
}

function writeWavFile(title: string, pcm: Int16Array, options: ExportWavOptions) {
  const wav = encodeWav(pcm, SAMPLE_RATE, 2);
  const outDir = options.dir ?? path.resolve("exports");
  const filePath = options.outputPath ?? path.join(outDir, `${slugifyTitle(title)}.wav`);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const replaced = fs.existsSync(filePath);
  writeFileAtomic(filePath, wav);
  return {
    filePath,
    durationSec: pcm.length / 2 / SAMPLE_RATE,
    bytes: wav.byteLength,
    replaced,
  };
}

export function exportSongToWav(song: Song, options: ExportWavOptions = {}) {
  const pcm = renderSongToPcm(song, {
    mode: options.mode ?? "song",
    patternIndex: options.patternIndex,
    loops: options.loops ?? 1,
  });
  return writeWavFile(song.title, pcm, options);
}

export async function exportSongToWavWithChip(song: Song, options: ExportWavOptions = {}) {
  const { title } = song;
  const pcm = await renderSongToPcmWithChip(song, {
    mode: options.mode ?? "song",
    patternIndex: options.patternIndex,
    loops: options.loops ?? 1,
  });
  return writeWavFile(title, pcm, options);
}
