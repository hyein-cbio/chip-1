# Third-party notices

CHIP-1's own code remains licensed under [AGPL-3.0-only](./LICENSE). It loads the unmodified audio cores and preset APIs from the installed `tetorica-fm2612` package. The copyright notices, license terms, and source or rebuild information are retained in that dependency, including in the desktop bundle. In an npm installation, the paths below are relative to the resolved `tetorica-fm2612` package directory; in the desktop bundle, they are relative to `app.asar/node_modules/tetorica-fm2612/`.

| Core used by CHIP-1 | License | Notice in `tetorica-fm2612` |
| --- | --- | --- |
| Sega PSG (SN76489-compatible), original Tetorica core | BSD-3-Clause | `licenses/tetorica_sega_psg/LICENSE` |
| MAME AY-3-8910 | BSD-3-Clause | `licenses/mame-ay8910/LICENSE` |
| MAME HuC6280 | BSD-3-Clause | `licenses/mame-huc6280/LICENSE` |
| ymfm (YM2413, YM2612, YM3812, YMF262, YM2151) | BSD-3-Clause | `LICENSE` |
| MAME Game Boy APU | BSD-3-Clause | `licenses/mame-gameboy/LICENSE` |
| JSNES NES APU | Apache-2.0 | `licenses/jsnes/` |
| chips/m6581 SID | zlib | `licenses/chips-m6581/` |

See the dependency's `THIRD_PARTY_LICENSES.txt`, `licenses/`, and `sources/` for its full notices and source information, including optional cores shipped upstream but not used by CHIP-1 (such as the LGPL-licensed SNES S-DSP and Nuked-OPN2 cores). CHIP-1 also uses `tui` (Apache-2.0) and VexFlow (MIT). The MCP bridge uses `@modelcontextprotocol/server` and `@modelcontextprotocol/core` (Apache-2.0, with legacy MIT-covered contributions as described in their `LICENSE` files), `@opentelemetry/api` (Apache-2.0), and Zod (MIT). The installed packages retain their `LICENSE` files.

[ChipTune Studio](https://github.com/djgene01/ChipTuneStudio/tree/8a9fcb995c1212bb02f0f79590cc968e89c52a76), copyright © 2026 Eugene Bosman, was consulted for its supported hardware list. It is distributed under the [MIT License](https://github.com/djgene01/ChipTuneStudio/blob/8a9fcb995c1212bb02f0f79590cc968e89c52a76/LICENSE). No code, demo songs, presets, samples, or other assets from that project are bundled here.
