# AGENTS.md

## Commands
- Use Node.js 24+. `npm start` (or `npm run dev`) runs `src/index.ts` directly with Node's TypeScript stripping; no `dist/` build is needed.
- `npm test` — Node's test runner executes `test/*.test.ts`: `chip1.test.ts` (features), `hardening.test.ts` (security and data-loss regressions), and `i18n.test.ts` (CLI/TUI localization).
- `npm run typecheck` — checks `src/` and `test/` with `tsconfig.json` without emitting files. Keep it error-free.
- `npm run format -- <files>` — Prettier with `.prettierrc.json` (140 columns). The repository has not been reformatted as a whole, so format new files fully and keep edits to existing files within 140 columns instead of reformatting them.

## Build and packaging
- `npm run build` uses `tsconfig.build.json` to transpile only `src/` from TypeScript to JavaScript in `dist/`. The installed `chip-1` command runs `dist/index.js`.
- Edit and commit source files, not `dist/`: the generated directory is gitignored and can be rebuilt. npm still ships it via `package.json`'s `files` list, and `prepack` rebuilds it before `npm pack` or `npm publish`.
- `npm run build:audio` (`native/build.mjs`) is separate: it compiles the macOS CoreAudio helper into `~/Library/Caches/chip-1/chip1-audio-<source hash>`, the same place the editor builds it on first launch. It works from a checkout (`src/`) and from an installed package (`dist/`). npm ships `native/chip1-audio.c` and `native/build.mjs`, never a binary; nothing is written into the package directory at runtime, and clang only runs when `xcode-select -p` finds developer tools.

## Conventions
- Docs are bilingual: `README.md` is English and must contain no Korean text; `README.ko.md` is the Korean translation. Keep both in sync (same sections, bullets, code blocks) and list both in `package.json` `files`.
- Song files (`.chip.json`) are untrusted input: load them only through `loadSongFromFile` / `normalizeSong` (`src/model/songSchema.ts`).
- Web Score HTML: embed data with `jsonForScript`, never `innerHTML` with song text; keep the CSP script hashes valid.
- Writes to user files go through `writeFileAtomic`; saving must never overwrite a different song (`saveSongToFile` with `previousPath`).

## Localization
- Add or update user-facing CLI/TUI messages in both `src/i18n/en.ts` and `src/i18n/ko.ts`, and use `getMessages` from `src/i18n/index.ts` instead of adding hard-coded UI strings. Some panels still use English.
- English is the default. `--lang en|ko` sets the startup language; the TUI picker (F5 or the `[EN]`/`[KO]` badge) switches it for the current session only. Keep localization out of saved songs and exported Web Scores.
