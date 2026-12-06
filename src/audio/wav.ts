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
const MAX_RENDER_SECONDS = 300;
const TAIL_SECONDS = 0.35;
const RENDER_SLICE_MS = 8;

function* renderSynthBlocks(
  synth: ChipSynth,
  mode: PlayMode,
  patternIndex: number | undefined,
  loops: number,
): Generator<Int16Array> {
  synth.setPlayMode(mode);
  if (patternIndex !== undefined) {
    synth.setActivePattern(patternIndex);
  }
  synth.start(true);

  let completedLoops = 0;
  const maxBlocks = Math.ceil((SAMPLE_RATE * MAX_RENDER_SECONDS) / RENDER_BLOCK_FRAMES);

  for (let b = 0; b < maxBlocks && completedLoops < loops; b++) {
    const buf = new Int16Array(RENDER_BLOCK_FRAMES * 2);
    const isFinalLoop = completedLoops === loops - 1;
    if (synth.renderBlock(buf, RENDER_BLOCK_FRAMES, isFinalLoop)) {
      completedLoops++;
    }
    yield buf;
  }

  synth.stop(false);
  const tailBlocks = Math.ceil((SAMPLE_RATE * TAIL_SECONDS) / RENDER_BLOCK_FRAMES);
  for (let t = 0; t < tailBlocks; t++) {
    const buf = new Int16Array(RENDER_BLOCK_FRAMES * 2);
    synth.renderBlock(buf, RENDER_BLOCK_FRAMES, false);
    yield buf;
  }
}

function concatBlocks(chunks: readonly Int16Array[]): Int16Array {
  const totalSamples = chunks.reduce((acc, c) => acc + c.length, 0);
  const pcm = new Int16Array(totalSamples);
  let offset = 0;
  for (const c of chunks) {
    pcm.set(c, offset);
    offset += c.length;
  }
  return pcm;
}

function renderSynthLoop(
  synth: ChipSynth,
  mode: PlayMode,
  patternIndex: number | undefined,
  loops: number,
): Int16Array {
  return concatBlocks([...renderSynthBlocks(synth, mode, patternIndex, loops)]);
}

async function renderSynthLoopAsync(
  synth: ChipSynth,
  mode: PlayMode,
  patternIndex: number | undefined,
  loops: number,
): Promise<Int16Array> {
  const chunks: Int16Array[] = [];
  let sliceStart = performance.now();
  for (const block of renderSynthBlocks(synth, mode, patternIndex, loops)) {
    chunks.push(block);
    if (performance.now() - sliceStart >= RENDER_SLICE_MS) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      sliceStart = performance.now();
    }
  }
  return concatBlocks(chunks);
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

/** Async PCM renderer using the song's REAL hardware WASM sound chip (NES/GB/YM2413/SID/YM2612). */
export async function renderSongToPcmWithChip(
  song: Song,
  options: { mode?: PlayMode; patternIndex?: number; loops?: number } = {},
): Promise<Int16Array> {
  const copy = cloneSong(song);
  const synth = new ChipSynth(copy);
  try {
    await synth.setChipEngine(copy.chip ?? "nes");
    return await renderSynthLoopAsync(
      synth,
      options.mode ?? "song",
      options.patternIndex,
      Math.max(1, options.loops ?? 1),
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

function writeWavFile(song: Song, pcm: Int16Array, options: ExportWavOptions) {
  const wav = encodeWav(pcm, SAMPLE_RATE, 2);
  const outDir = options.dir ?? path.resolve("exports");
  const filePath = options.outputPath ?? path.join(outDir, `${slugifyTitle(song.title)}.wav`);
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
  return writeWavFile(song, pcm, options);
}

export async function exportSongToWavWithChip(song: Song, options: ExportWavOptions = {}) {
  const pcm = await renderSongToPcmWithChip(song, {
    mode: options.mode ?? "song",
    patternIndex: options.patternIndex,
    loops: options.loops ?? 1,
  });
  return writeWavFile(song, pcm, options);
}
