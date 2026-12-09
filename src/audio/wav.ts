import path from "node:path";
import { slugifyTitle, writeExportFile } from "../model/project.ts";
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
    await synth.setChipEngine(copy.chip);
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

export function wavHeader(dataBytes: number, sampleRate = SAMPLE_RATE, channels = 2): Buffer {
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
  return header;
}

const pcmBytes = (pcm: Int16Array) => new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);

export function encodeWav(pcm: Int16Array, sampleRate = SAMPLE_RATE, channels = 2): Buffer {
  return Buffer.concat([wavHeader(pcm.byteLength, sampleRate, channels), pcmBytes(pcm)]);
}

export async function exportSongToWavWithChip(song: Song, options: ExportWavOptions = {}) {
  const { title } = song;
  const pcm = await renderSongToPcmWithChip(song, {
    mode: options.mode ?? "song",
    patternIndex: options.patternIndex,
    loops: options.loops ?? 1,
  });
  const filePath = options.outputPath ?? path.join(options.dir ?? path.resolve("exports"), `${slugifyTitle(title)}.wav`);
  // Write the header and the PCM in place instead of copying a long render into one buffer.
  const replaced = writeExportFile(filePath, [wavHeader(pcm.byteLength), pcmBytes(pcm)]);
  return { filePath, durationSec: pcm.length / 2 / SAMPLE_RATE, bytes: 44 + pcm.byteLength, replaced };
}
