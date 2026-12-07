import { execFileSync } from "node:child_process";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");
const buildDir = path.join(root, "desktop-build");
export const nativeAudio = path.join(buildDir, "chip1-audio");

export async function buildDesktop(platform = process.platform, arch = process.arch) {
  const rendererDir = path.join(buildDir, "renderer");
  await mkdir(rendererDir, { recursive: true });
  await build({
    absWorkingDir: root,
    entryPoints: ["desktop/renderer.js"],
    bundle: true,
    format: "esm",
    outdir: rendererDir,
    legalComments: "inline",
  });
  await copyFile(path.join(root, "desktop/index.html"), path.join(rendererDir, "index.html"));
  const licensesDir = path.join(buildDir, "licenses");
  await mkdir(licensesDir, { recursive: true });
  for (const pkg of ["xterm", "addon-fit", "addon-webgl"]) {
    await copyFile(path.join(root, "node_modules", "@xterm", pkg, "LICENSE"),
      path.join(licensesDir, "xterm-" + pkg + ".txt"));
  }

  if (platform === "darwin") {
    const targets = arch === "x64" ? ["x86_64"] : arch === "arm64" ? ["arm64"] :
      arch === "universal" || arch === "all" ? ["x86_64", "arm64"] : [];
    if (!targets.length) throw new Error("Unsupported macOS architecture: " + arch);
    execFileSync("clang", [
      ...targets.flatMap((target) => ["-arch", target]),
      "-O2", "-Wall", "-framework", "AudioToolbox", "-o", nativeAudio,
      path.join(root, "native", "chip1-audio.c"),
    ], { stdio: "inherit" });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) await buildDesktop();
