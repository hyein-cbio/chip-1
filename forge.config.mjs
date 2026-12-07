import { buildDesktop, nativeAudio } from "./desktop/build.mjs";

const runtimeFiles = new Set([
  "", "/", "/package.json", "/LICENSE", "/desktop", "/desktop/main.mjs",
  "/desktop/editor.mjs", "/desktop/preload.cjs", "/desktop-build",
]);
const runtimeDirs = ["/dist", "/node_modules", "/desktop-build/renderer", "/desktop-build/licenses"];

export default {
  packagerConfig: {
    appBundleId: "io.github.hyein-cbio.chip1",
    asar: true,
    // Keep local songs, exports, and checkout configuration out of the app.
    ignore: (file) => !runtimeFiles.has(file) &&
      !runtimeDirs.some((dir) => file === dir || file.startsWith(dir + "/")),
  },
  hooks: {
    // Only the packaged desktop app needs this entry point; npm still ships the CLI.
    readPackageJson: (_config, manifest) => ({ ...manifest, main: "desktop/main.mjs" }),
    generateAssets: async (config, platform, arch) => {
      await buildDesktop(platform, arch);
      config.packagerConfig.extraResource = platform === "darwin" ? [nativeAudio] : [];
    },
  },
  makers: [
    { name: "@electron-forge/maker-dmg", platforms: ["darwin"] },
    { name: "@electron-forge/maker-squirrel", platforms: ["win32"], config: { name: "chip1" } },
    { name: "@electron-forge/maker-deb", platforms: ["linux"] },
  ],
};
