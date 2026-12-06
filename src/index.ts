#!/usr/bin/env node
import { runApp } from "tui";
import { exportSongToWavWithChip } from "./audio/wav.ts";
import { exportSongToWebScore } from "./export/webScore.ts";
import { SONG_PRESETS } from "./model/presets.ts";
import { loadSongFromFile } from "./model/project.ts";
import { type ChipEngineId, chipEngineInfo, isChipEngineId, type Song } from "./model/types.ts";
import { createChip1App } from "./ui/app.ts";

function printHelp(): void {
  console.log(`CHIP-1 — Handwritten Score Chiptune TUI DAW (vercel-labs/tui + tetorica-fm2612 WASM)

Usage:
  node src/index.ts [song.chip.json] [options]

Options:
  --preset <id>        Start with preset: overworld | lullaby | neon | boss | c64 | blank
  --chip <id>          Override sound chip: nes | gameboy | ym2413 | sid | ym2612 | dsp
  --export-wav <path>    Render song through its real sound chip to .wav and exit
  --export-score <path>  Export interactive VexFlow Web Score (.html) and exit
  --theme <paper|neon>   Default theme for --export-score (default: paper)
  --no-audio             Omit embedded chip WAV audio in --export-score
  --headless             Run without system audio output (visual-only)
  -h, --help           Show this help message
`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let presetId = "overworld";
  let chipOverride: ChipEngineId | null = null;
  let filePath: string | null = null;
  let exportWavPath: string | null = null;
  let exportScorePath: string | null = null;
  let scoreTheme: "paper" | "neon" = "paper";
  let scoreEmbedAudio = true;
  let headless = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-h" || arg === "--help") {
      printHelp();
      return;
    }
    if (arg === "--headless") {
      headless = true;
      continue;
    }
    if (arg === "--no-audio") {
      scoreEmbedAudio = false;
      continue;
    }
    if (arg === "--theme" && args[i + 1]) {
      const t = args[++i];
      if (t === "paper" || t === "neon") scoreTheme = t;
      continue;
    }
    if (arg === "--preset" && args[i + 1]) {
      presetId = args[++i];
      continue;
    }
    if (arg === "--chip" && args[i + 1]) {
      const val = args[++i];
      if (isChipEngineId(val)) {
        chipOverride = val;
      }
      continue;
    }
    if (arg === "--export-wav" && args[i + 1]) {
      exportWavPath = args[++i];
      continue;
    }
    if (arg === "--export-score" && args[i + 1]) {
      exportScorePath = args[++i];
      continue;
    }
    if (!arg.startsWith("-")) {
      filePath = arg;
    }
  }

  let initialSong: Song;
  if (filePath) {
    initialSong = loadSongFromFile(filePath);
  } else {
    const preset = SONG_PRESETS.find((p) => p.id === presetId) ?? SONG_PRESETS[0];
    initialSong = preset.create();
  }
  if (chipOverride) {
    initialSong.chip = chipOverride;
  }

  // Headless one-shot VexFlow Web Score (.html) export!
  if (exportScorePath) {
    const res = await exportSongToWebScore(initialSong, {
      outputPath: exportScorePath,
      embedAudio: scoreEmbedAudio,
      defaultTheme: scoreTheme,
    });
    const chipName = chipEngineInfo(initialSong.chip).name;
    console.log(
      `Exported Web Score "${initialSong.title}" [${chipName}] -> ${res.filePath} (${res.bars} bars, ${Math.round(res.bytes / 1024)} KB${res.hasEmbeddedAudio ? ", embedded audio" : ""})`,
    );
    return;
  }

  // Headless one-shot WAV export using REAL emulated hardware sound chip!
  if (exportWavPath) {
    const res = await exportSongToWavWithChip(initialSong, {
      mode: "song",
      outputPath: exportWavPath,
    });
    const chipName = chipEngineInfo(initialSong.chip).name;
    console.log(
      `Exported "${initialSong.title}" [${chipName}] -> ${res.filePath} (${res.durationSec.toFixed(2)}s, ${Math.round(res.bytes / 1024)} KB)`,
    );
    return;
  }

  let stopApp: (() => void) | null = null;
  const controller = createChip1App({
    initialSong,
    initialSongPath: filePath,
    headlessAudio: headless,
    onQuit: () => stopApp?.(),
  });

  await controller.initChip();
  controller.startAudio();

  const app = runApp(controller.options);
  stopApp = () => app.stop();

  const code = await app.done();
  controller.dispose();
  if (code !== 0) {
    try {
      const recovered = controller.saveRecovery();
      if (recovered) {
        console.error(`CHIP-1: unsaved changes were kept in ${recovered}`);
      }
    } catch (err) {
      console.error(`CHIP-1: could not write a recovery copy: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (code !== 0 && code !== 130) {
    process.exitCode = code;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
