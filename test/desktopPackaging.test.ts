import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";

const require = createRequire(import.meta.url);

it("keeps both legacy installer dependency chains working with patched glob", async t => {
  // Use the same registration path as Forge, then load the packages through their actual parents.
  await import(new URL("../forge.config.mjs", import.meta.url).href);
  const deb = createRequire(require.resolve("@electron-forge/maker-deb"));
  const debInstaller = createRequire(deb.resolve("electron-installer-debian"));
  const common = createRequire(debInstaller.resolve("electron-installer-common/package.json"));
  const squirrel = createRequire(require.resolve("@electron-forge/maker-squirrel"));
  const winInstaller = createRequire(squirrel.resolve("electron-winstaller"));
  const temp = createRequire(winInstaller.resolve("temp"));
  const rimraf: {
    (pattern: string, callback: (error: Error | null) => void): void;
    sync(pattern: string): void;
  } = temp("rimraf");

  const root = await mkdtemp(path.join(os.tmpdir(), "chip1-maker-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const resources = path.join(root, "Test App.app", "Contents", "Resources");
  const source = path.join(root, "app contents");
  await mkdir(resources, { recursive: true });
  await mkdir(source);
  const metadata = { name: "chip1-test", version: "1.0.0" };
  await writeFile(path.join(source, "package.json"), JSON.stringify(metadata));
  await writeFile(path.join(source, ".hidden"), "carried through the archive");

  // The old asar crawler promisifies `glob.glob`; the Debian metadata finder promisifies `glob` itself.
  const archive = path.join(resources, "app.asar");
  await winInstaller("@electron/asar").createPackage(source, archive);
  assert.equal(winInstaller("@electron/asar").extractFile(archive, ".hidden").toString(), "carried through the archive");
  assert.deepEqual(await common("./src/readmetadata.js")({ src: root, logger: () => {} }), metadata);
  await common("@electron/asar").createPackage(source, path.join(root, "deb-side.asar"));

  // The Windows installer's temporary-file cleaner uses both callback glob and glob.sync via rimraf.
  const scratch = path.join(root, "scratch");
  await mkdir(scratch);
  const cleanup = ["old-async.tmp", "old-sync.tmp", "keep.txt"];
  await Promise.all(cleanup.map(file => writeFile(path.join(scratch, file), file)));
  await new Promise<void>((resolve, reject) => {
    rimraf(path.join(scratch, "old-a*.tmp"), error => error ? reject(error) : resolve());
  });
  rimraf.sync(path.join(scratch, "old-s*.tmp"));
  await assert.rejects(readFile(path.join(scratch, cleanup[0])), { code: "ENOENT" });
  await assert.rejects(readFile(path.join(scratch, cleanup[1])), { code: "ENOENT" });
  assert.equal(await readFile(path.join(scratch, cleanup[2]), "utf8"), cleanup[2]);
});
