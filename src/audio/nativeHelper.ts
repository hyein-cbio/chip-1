import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const NATIVE_SRC = fileURLToPath(new URL("../../native/chip1-audio.c", import.meta.url));

export function defaultHelperCacheDir(): string {
  return path.join(os.homedir(), "Library", "Caches", "chip-1");
}

/**
 * Returns the macOS CoreAudio helper built from the shipped source, building it with clang if needed.
 * The binary lives in the user's cache under the source hash: never in the package directory, and
 * never a build of older source. Resolves to null when the helper cannot be built.
 */
export async function nativeAudioHelper(cacheDir = defaultHelperCacheDir()): Promise<string | null> {
  if (process.platform !== "darwin") return null;
  const source = await fs.readFile(NATIVE_SRC).catch(() => null);
  if (!source) return null;
  const binary = path.join(cacheDir, `chip1-audio-${createHash("sha256").update(source).digest("hex").slice(0, 16)}`);
  if ((await fs.stat(binary).catch(() => null))?.isFile()) return binary;
  const tmp = `${binary}.${process.pid}.tmp`;
  try {
    await fs.mkdir(cacheDir, { recursive: true, mode: 0o700 });
    await run("clang", ["-O2", "-Wall", "-framework", "AudioToolbox", "-o", tmp, NATIVE_SRC]);
    await fs.rename(tmp, binary);
    return binary;
  } catch {
    // A failed cleanup must not keep the editor from falling back to another player.
    await fs.rm(tmp, { force: true }).catch(() => {});
    return null;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const binary = await nativeAudioHelper();
  if (binary) console.log(binary);
  else {
    console.error("Could not build the CoreAudio helper (macOS with clang required).");
    process.exitCode = 1;
  }
}
