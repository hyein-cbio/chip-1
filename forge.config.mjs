import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { FusesPlugin } from "@electron-forge/plugin-fuses";
import { FuseV1Options, FuseVersion } from "@electron/fuses";
import { buildDesktop, nativeAudio } from "./desktop/build.mjs";
import { MakerDMG } from "./desktop/maker-dmg.mjs";

// The Linux and Windows makers still use glob 7's callback API. Route just
// those CommonJS callers to the adapter while the lockfile uses patched glob.
const legacyGlobCallers = /\/node_modules\/(?:electron-installer-common\/src\/(?:installer|readmetadata)\.js|@electron\/asar\/lib\/crawlfs\.js|rimraf\/rimraf\.js)$/;
const globAdapter = fileURLToPath(new URL("./desktop/legacy-glob.cjs", import.meta.url));
registerHooks({
  resolve(specifier, context, nextResolve) {
    const legacyGlob = specifier === "glob" && context.conditions.includes("require") &&
      legacyGlobCallers.test(context.parentURL ?? "");
    return nextResolve(legacyGlob ? globAdapter : specifier, context);
  },
});

const runtimeFiles = new Set([
  "", "/", "/package.json", "/LICENSE", "/THIRD_PARTY_NOTICES.md", "/desktop", "/desktop/main.mjs",
  "/desktop/editor.mjs", "/desktop/preload.cjs", "/desktop-build",
]);
const runtimeDirs = ["/dist", "/node_modules", "/desktop-build/renderer", "/desktop-build/licenses"];

export default {
  packagerConfig: {
    appBundleId: "io.github.hyein-cbio.chip1",
    asar: true,
    // Seal the final bundle after the fuses, app metadata, and ASAR digest have changed.
    // Local ad-hoc signing requires no certificate and does not notarize the app.
    osxSign: {
      identity: "-",
      identityValidation: false,
      preAutoEntitlements: false,
      continueOnError: false,
      optionsForFile: () => ({
        // Ad-hoc signatures have no Team ID for hardened-runtime library validation.
        hardenedRuntime: false,
        entitlements: fileURLToPath(new URL("./desktop/local-entitlements.plist", import.meta.url)),
      }),
    },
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
  plugins: [new FusesPlugin({
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  })],
  makers: [
    new MakerDMG(),
    { name: "@electron-forge/maker-squirrel", platforms: ["win32"], config: { name: "chip1" } },
    // Packager names the Linux executable after productName; the installer would look for the npm name.
    { name: "@electron-forge/maker-deb", platforms: ["linux"], config: { options: { bin: "CHIP-1" } } },
  ],
};
