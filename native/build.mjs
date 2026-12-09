// `npm run build:audio`: builds the CoreAudio helper into the user cache from a checkout or an installed package.
import { existsSync } from "node:fs";

const source = new URL("../src/audio/nativeHelper.ts", import.meta.url);
const entry = existsSync(source) ? source : new URL("../dist/audio/nativeHelper.js", import.meta.url);
const { nativeAudioHelper } = await import(entry.href);
const binary = await nativeAudioHelper();
if (binary) {
  console.log(binary);
} else {
  console.error("Could not build the CoreAudio helper. It needs macOS with the Xcode Command Line Tools.");
  process.exitCode = 1;
}
