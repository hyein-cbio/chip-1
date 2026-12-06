# AGENTS.md

## Commands
- `npm test` — node:test suites in `test/*.test.ts` (`chip1.test.ts` = features, `hardening.test.ts` = security / data-loss regressions).
- `npm run typecheck` — `tsc -p tsconfig.json` (src + test, no emit). Must stay at 0 errors.
- `npm run build` — compiles `src/` to `dist/` (the `chip-1` bin points at `dist/index.js`; `prepack` runs it). `dist/` is gitignored.
- `npm start` — runs `src/index.ts` directly (Node 24+ type stripping).

## Conventions
- Docs are bilingual: `README.md` is English and must contain no Korean text; `README.ko.md` is the Korean translation. Keep both in sync (same sections, bullets, code blocks) and list both in `package.json` `files`.
- Song files (`.chip.json`) are untrusted input: load them only through `loadSongFromFile` / `normalizeSong` (`src/model/songSchema.ts`).
- Web Score HTML: embed data with `jsonForScript`, never `innerHTML` with song text; keep the CSP script hashes valid.
- Writes to user files go through `writeFileAtomic`; saving must never overwrite a different song (`saveSongToFile` with `previousPath`).

## Planned
- In-app i18n: UI strings (mode badges, status messages, help dialog) are currently mixed Korean/English and hard-coded in `src/ui/*.ts`. Extract them into a locale layer (en / ko) before adding new UI text.
