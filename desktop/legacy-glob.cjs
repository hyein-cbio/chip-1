// Build-only adapter for the glob 7 entry points used by the legacy makers.
const { callbackify } = require("node:util");
const { glob, globSync, hasMagic } = require("glob");

function globOptions(options) {
  return { windowsPathsNoEscape: process.platform === "win32", ...options };
}

const globWithCallback = callbackify(async (pattern, options) => {
  const matches = await glob(pattern, globOptions(options));
  return options?.nosort ? matches : matches.sort((a, b) => a.localeCompare(b, "en"));
});

function legacyGlob(pattern, options, callback) {
  if (typeof options === "function") return globWithCallback(pattern, options);
  return globWithCallback(pattern, options, callback);
}

legacyGlob.glob = legacyGlob;
legacyGlob.sync = (pattern, options) => {
  const matches = globSync(pattern, globOptions(options));
  return options?.nosort ? matches : matches.sort((a, b) => a.localeCompare(b, "en"));
};
legacyGlob.hasMagic = (pattern, options) => hasMagic(pattern, { magicalBraces: true, ...globOptions(options) });

module.exports = legacyGlob;
