import { runApp } from "tui";
import { exportSongToWavWithChip } from "./audio/wav.ts";
import { exportSongToWebScore } from "./export/webScore.ts";
import { DEFAULT_LOCALE, getMessages, isLocale } from "./i18n/index.ts";
import { validSessionName } from "./mcp/sessionName.ts";
import { SONG_PRESETS } from "./model/presets.ts";
import { loadSongFromFile, type SongFileRevision } from "./model/project.ts";
import { stripUnsafeText } from "./model/songSchema.ts";
import { type ChipEngineId, chipEngineInfo, isChipEngineId, type Song } from "./model/types.ts";
import { createChip1App } from "./ui/app.ts";

export async function runEditorCli(args: string[]): Promise<void> {
  let locale = DEFAULT_LOCALE;
  let help = false;
  let presetId = "overworld";
  let chipOverride: ChipEngineId | null = null;
  let filePath: string | null = null;
  let exportWavPath: string | null = null;
  let exportScorePath: string | null = null;
  let scoreTheme: "paper" | "neon" = "paper";
  let scoreEmbedAudio = true;
  let headless = false;
  let mcpSession: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-h" || arg === "--help") {
      help = true;
      continue;
    }
    if (arg === "--lang" || arg.startsWith("--lang=")) {
      const value = arg === "--lang" ? args[++i] : arg.slice("--lang=".length);
      if (!isLocale(value)) {
        console.error(getMessages(locale).cli.invalidLanguage);
        process.exitCode = 1;
        return;
      }
      locale = value;
      continue;
    }
    if (arg === "--mcp-session" || arg.startsWith("--mcp-session=")) {
      const value = arg === "--mcp-session" ? args[++i] : arg.slice("--mcp-session=".length);
      if (!validSessionName(value)) {
        console.error(getMessages(locale).cli.invalidMcpSession);
        process.exitCode = 1;
        return;
      }
      mcpSession = value;
      continue;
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

  // Resolve the language before printing help, regardless of option order.
  if (help) {
    console.log(getMessages(locale).cli.help);
    return;
  }

  let initialSong: Song;
  let initialSongFile: SongFileRevision | null = null;
  if (filePath) {
    const loaded = loadSongFromFile(filePath, { withRevision: true });
    initialSong = loaded.song;
    initialSongFile = loaded.revision;
  } else {
    const preset = SONG_PRESETS.find((p) => p.id === presetId) ?? SONG_PRESETS[0];
    initialSong = preset.create();
  }
  if (chipOverride) {
    initialSong.chip = chipOverride;
  }

  // Headless one-shot VexFlow Web Score (.html) export!
  if (exportScorePath) {
    if (initialSong.order.some(index => initialSong.patterns[index]?.triplets)) throw new Error(getMessages(locale).status.tripletScore);
    const res = await exportSongToWebScore(initialSong, {
      outputPath: exportScorePath,
      embedAudio: scoreEmbedAudio,
      defaultTheme: scoreTheme,
    });
    const chipName = chipEngineInfo(initialSong.chip).name;
    console.log(
      `Exported Web Score "${initialSong.title}" [${chipName}] -> ${stripUnsafeText(res.filePath)} (${res.bars} bars, ${Math.round(res.bytes / 1024)} KB${res.hasEmbeddedAudio ? ", embedded audio" : ""})`,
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
      `Exported "${initialSong.title}" [${chipName}] -> ${stripUnsafeText(res.filePath)} (${res.durationSec.toFixed(2)}s, ${Math.round(res.bytes / 1024)} KB)`,
    );
    return;
  }

  let stopApp: (() => void) | null = null;
  const controller = createChip1App({
    locale,
    initialSong,
    initialSongFile,
    headlessAudio: headless,
    onQuit: () => stopApp?.(),
  });

  let closeMcp: (() => void) | undefined;
  let code: number;
  try {
    await controller.initChip();
    if (mcpSession) {
      const { listenForMcp } = await import("./mcp/listener.ts");
      closeMcp = await listenForMcp(mcpSession, controller.mcp);
    }
    controller.startAudio();
    const app = runApp(controller.options);
    stopApp = () => app.stop();
    code = await app.done();
  } finally {
    try {
      closeMcp?.();
    } finally {
      controller.dispose();
    }
  }
  if (code !== 0) {
    try {
      const recovered = controller.saveRecovery();
      if (recovered) {
        console.error(`CHIP-1: unsaved changes were kept in ${stripUnsafeText(recovered)}`);
      }
    } catch (err) {
      console.error(stripUnsafeText(`CHIP-1: could not write a recovery copy: ${err instanceof Error ? err.message : String(err)}`));
    }
  }
  if (code !== 0 && code !== 130) {
    process.exitCode = code;
  }
}
