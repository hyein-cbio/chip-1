import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rename, rm, symlink } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { MakerBase } from "@electron-forge/maker-base";

const run = promisify(execFile);

// Use the macOS tools directly; the installer does not need third-party image parsing or native addons.
export class MakerDMG extends MakerBase {
  name = "dmg";
  defaultPlatforms = ["darwin"];

  isSupportedOnCurrentPlatform() {
    return process.platform === "darwin";
  }

  async make({ dir, makeDir, appName, packageJSON, targetArch }) {
    const outDir = path.resolve(makeDir, "dmg", targetArch);
    const outPath = path.join(outDir, `${appName}-${packageJSON.version}-${targetArch}.dmg`);
    await mkdir(outDir, { recursive: true });
    const stage = await mkdtemp(path.join(outDir, ".dmg-"));
    try {
      const contents = path.join(stage, "contents");
      await mkdir(contents);
      const bundle = `${appName}.app`;
      await run("/usr/bin/ditto", [path.join(dir, bundle), path.join(contents, bundle)]);
      await symlink("/Applications", path.join(contents, "Applications"));
      const image = path.join(stage, "installer.dmg");
      await run("/usr/bin/hdiutil", ["create", "-srcfolder", contents, "-volname", appName,
        "-fs", "HFS+", "-format", "UDZO", image]);
      await rename(image, outPath);
      return [outPath];
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
}
