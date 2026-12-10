import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { exportSongToWavWithChip } from "./audio/wav.ts";
import { exportSongToMidi } from "./export/midi.ts";
import { exportSongToWebScore } from "./export/webScore.ts";
import { DEFAULT_LOCALE, getMessages, isLocale } from "./i18n/index.ts";
import { validSessionName } from "./mcp/sessionName.ts";
import { SONG_PRESETS } from "./model/presets.ts";
import { loadSongFromFile, type SongFileRevision } from "./model/project.ts";
import { stripUnsafeText } from "./model/songSchema.ts";
import { CHIP_ENGINES, chipEngineInfo, isChipEngineId, type Song } from "./model/types.ts";
import { createChip1App } from "./ui/app.ts";
import { type EditorApp, runEditorSession } from "./ui/session.ts";

const OPTIONS = {
  help: { type: "boolean", short: "h" },
  lang: { type: "string" },
  "mcp-session": { type: "string" },
  headless: { type: "boolean" },
  "no-audio": { type: "boolean" },
  theme: { type: "string" },
  preset: { type: "string" },
  chip: { type: "string" },
  "export-wav": { type: "string" },
  "export-score": { type: "string" },
  "export-midi": { type: "string" },
} as const;

function fail(message: string): void {
  console.error(stripUnsafeText(message, true));
  process.exitCode = 1;
}

function resolvedTarget(file: string): string {
  try {
    return fs.realpathSync.native(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // Resolve aliases through parent folders even when the export file doesn't exist yet.
    const parent = path.dirname(file);
    return parent === file ? path.resolve(file) : path.join(resolvedTarget(parent), path.basename(file));
  }
}

function sameFile(a: string, b: string): boolean {
  const resolvedA = resolvedTarget(a);
  const resolvedB = resolvedTarget(b);
  // Avoid case-only destinations on systems that commonly alias them.
  const foldCase = process.platform === "win32" || process.platform === "darwin";
  if (resolvedA === resolvedB || (foldCase && resolvedA.toLowerCase() === resolvedB.toLowerCase())) return true;
  const statA = fs.statSync(resolvedA, { throwIfNoEntry: false });
  const statB = fs.statSync(resolvedB, { throwIfNoEntry: false });
  return !!statA && !!statB && statA.dev === statB.dev && statA.ino === statB.ino;
}

export async function runEditorCli(args: string[]): Promise<void> {
  // Resolve the language before anything else is printed, regardless of option order.
  const { tokens } = parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: false, tokens: true });
  const lastOption = (name: string) => tokens.filter((token) => token.kind === "option").findLast((token) => token.name === name);
  const lang = lastOption("lang");
  if (lang && !isLocale(lang.value)) return fail(getMessages(DEFAULT_LOCALE).cli.invalidLanguage);
  const locale = isLocale(lang?.value) ? lang.value : DEFAULT_LOCALE;
  const messages = getMessages(locale);
  const m = messages.cli;
  const session = lastOption("mcp-session");
  if (session && !validSessionName(session.value)) return fail(m.invalidMcpSession);

  let parsed;
  try {
    parsed = parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (err) {
    return fail(m.invalidArguments(err instanceof Error ? err.message : String(err)));
  }
  const { values, positionals } = parsed;
  if (values.help) {
    console.log(m.help);
    return;
  }
  if (positionals.length > 1) return fail(m.oneSong);
  if (values.theme !== undefined && values.theme !== "paper" && values.theme !== "neon") return fail(m.invalidTheme);
  if (values.chip !== undefined && !isChipEngineId(values.chip)) return fail(m.invalidChip(CHIP_ENGINES.map(({ id }) => id)));
  const preset = SONG_PRESETS.find((p) => p.id === (values.preset ?? "overworld"));
  if (!preset) return fail(m.invalidPreset(SONG_PRESETS.map(({ id }) => id)));
  const [filePath] = positionals;
  const exportScorePath = values["export-score"];
  const exportWavPath = values["export-wav"];
  const exportMidiPath = values["export-midi"];
  const targets = [exportScorePath, exportWavPath, exportMidiPath].filter((target) => target !== undefined);
  const exporting = targets.length > 0;
  // An option that would change nothing is a mistake to report, not to ignore.
  const unused = [
    [values.theme !== undefined && exportScorePath === undefined, m.requiresOption("--theme", "--export-score")],
    [values["no-audio"] && exportScorePath === undefined, m.requiresOption("--no-audio", "--export-score")],
    [values.preset !== undefined && filePath !== undefined, m.presetWithSong],
    [values["mcp-session"] !== undefined && exporting, m.notWithExport("--mcp-session")],
    [values.headless && exporting, m.notWithExport("--headless")],
  ] as const;
  const problem = unused.find(([applies]) => applies);
  if (problem) return fail(problem[1]);
  for (const [index, target] of targets.entries()) {
    if (targets.slice(0, index).some((other) => sameFile(other, target))) return fail(m.sameExportTarget(target));
    // An export must never replace the song it was made from, or any other song file.
    if (/\.chip\.json$/i.test(target) || (filePath !== undefined && sameFile(target, filePath))) {
      return fail(m.exportOverSong(target));
    }
  }

  let initialSong: Song;
  let initialSongFile: SongFileRevision | null = null;
  if (filePath !== undefined) {
    const loaded = loadSongFromFile(filePath, { withRevision: true });
    initialSong = loaded.song;
    initialSongFile = loaded.revision;
  } else {
    initialSong = preset.create();
  }
  if (values.chip !== undefined && isChipEngineId(values.chip)) initialSong.chip = values.chip;
  const chipName = chipEngineInfo(initialSong.chip).name;

  // Headless one-shot exports of the editable score or its rendered audio.
  if (exportScorePath !== undefined) {
    if (initialSong.order.some((index) => initialSong.patterns[index]?.triplets)) return fail(messages.status.tripletScore);
    const res = await exportSongToWebScore(initialSong, {
      outputPath: exportScorePath,
      embedAudio: !values["no-audio"],
      defaultTheme: values.theme === "neon" ? "neon" : "paper",
    });
    console.log(
      stripUnsafeText(
        m.exportedScore(initialSong.title, chipName, res.filePath, res.bars, Math.round(res.bytes / 1024), res.hasEmbeddedAudio),
      ),
    );
  }
  if (exportWavPath !== undefined) {
    const res = await exportSongToWavWithChip(initialSong, { mode: "song", outputPath: exportWavPath });
    console.log(stripUnsafeText(m.exportedWav(initialSong.title, chipName, res.filePath, res.durationSec, Math.round(res.bytes / 1024))));
  }
  if (exportMidiPath !== undefined) {
    const res = exportSongToMidi(initialSong, { outputPath: exportMidiPath });
    console.log(stripUnsafeText(m.exportedMidi(initialSong.title, res.filePath, res.bars)));
  }
  if (exporting) return;

  let app: EditorApp | null = null;
  const controller = createChip1App({
    locale,
    initialSong,
    initialSongFile,
    headlessAudio: values.headless,
    onQuit: () => app?.stop(),
  });
  const code = await runEditorSession(controller, {
    mcpSession: values["mcp-session"],
    started: (started) => {
      app = started;
    },
  });
  if (code !== 0 && code !== 130) {
    process.exitCode = code;
  }
}
