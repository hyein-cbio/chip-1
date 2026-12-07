# CHIP-1

**English** | [Korean](./README.ko.md)

**CHIP-1** is a keyboard-first, handwritten-score 8-bit chiptune TUI DAW built with [`vercel-labs/tui`](https://github.com/vercel-labs/tui) and real open-source hardware sound-chip emulators via [`tetorica-fm2612`](https://www.npmjs.com/package/tetorica-fm2612) (WASM).

![CHIP-1 overview: enter pitches first, then add rhythm and arrange patterns in the piano roll](https://raw.githubusercontent.com/hyein-cbio/chip-1/main/docs/assets/chip-1-overview.svg)

## Real Open-Source Hardware Sound Chips

Switch live between 6 sound engines (`Ctrl+I`):

| Chip | Open-Source Core | Sound Character |
| --- | --- | --- |
| **NES 2A03 APU** | JSNES WASM (`Apache-2.0`) | Authentic Famicom/NES 2 Pulse (with `$4001=$08` low-octave support) + 4-bit Triangle + LFSR Noise |
| **Game Boy DMG APU** | MAME WASM (`BSD-3-Clause`) | 2 Pulse + 4-bit Wave RAM Bass + LFSR Noise |
| **Yamaha YM2413 OPLL** | `ymfm` WASM (`BSD-3-Clause`) | MSX / Master System / Famicom VRC7 2-Op FM (15 ROM Voices + Rhythm Drums) |
| **Commodore 64 SID 6581** | `chips/m6581` WASM (`zlib`) | 3-Voice Pulse/Saw/Tri + Resonant Analog Lowpass Filter |
| **Sega Genesis YM2612** | `ymfm` WASM (`BSD-3-Clause`) | Mega Drive 4-Op FM (`fm-lead`, `fm-bass`, `fm-electric-piano`, `four-op-brass`) |
| **CHIP-1 Built-in DSP** | Pure TypeScript (`AGPL-3.0`) | Built-in zero-dependency PolyBLEP & LFSR hybrid synth |

## Handwritten 2-Pass Score Workflow (`Pitch Mode` → `Rhythm Mode`)

Write melodies the way you hum or jot them down on paper using **relative scale degrees (`1–7`)**, **`0` Rest**, **left-hand home-row durations (`q a s d f`)**, and a dedicated **2-pass Pitch → Rhythm** editor:

- **`1 2 3 4 5 6 7`**: Relative scale degrees (Do Re Mi Fa Sol La Ti) — `8/9` are unused; **`0`** inserts a rest.
- **`Shift + 1..7` (`! @ # $ % ^ &`)**: Sharp (`♯`, e.g., `Shift+4` = `4♯`).
- **`Option + 1..7` (`alt+1..7` or macOS `¡ ™ £ ¢ ∞ § ¶`)**: Flat (`♭`, e.g., `Option+6` = `6♭`).
- **Directional Pitch Relation (Up / Down / Same)**:
  - Default: Nearest musical motion (±6 semitones).
  - **`↑` (or `w`)**: Next note goes **↗ up** — e.g., `5` → `↑` → `3` jumps up an octave (`G5 → E6`).
  - **`↓` (or `x`)**: Next note goes **↘ down** — e.g., `3` → `↓` → `5` drops down (`E5 → G4`).
  - **`=` (or `e`)**: Next note stays the **= same**.
  - **`Shift+↑` (`W`) / `Shift+↓` (`X`) / `Shift+E`**: Re-apply direction to the note you just wrote.
- **Left-Hand Durations (`q a s d f`)**:
  - **`f`** = 4 beats (◉), **`d`** = 2 beats (○), **`s`** = 1 beat (♩), **`a`** = 1/2 beat (♪), **`q`** = 1/4 beat (♬).
  - **Dotted (`×1.5`)**: **`Option + f/d/s/a/q`** OR **`Shift + F/D/S/A/Q`** (or **`.`**).
- **`B` — 2-Pass Rhythm Mode (Pitch Mode ↔ Rhythm Mode)**:
  1. Type notes and rests quickly in Pitch Mode (e.g., `17654321` or `12305`).
  2. Press **`B`** to start Rhythm mode at the beginning of the selected pattern. If there’s nothing to edit in that pattern, select one with notes first. Each duration key (`s`, `Option+a`, `q`, `Shift+S`, `d`…) or click on a duration button sets the current item’s length and advances to the next. Right-click a duration button for its dotted value. Shorter durations pull later notes forward and longer ones push them back, even across patterns. Existing rests are preserved unless you edit their lengths. If the phrase spans multiple patterns, CHIP-1 switches to Song mode so you can hear it across pattern boundaries.
  3. Use `←` / `→` to move between notes and rests, `Home` / `End` to jump to the first or last item, and `0` to insert a rest before the current item. Press `B` again to return to Pitch mode.
  4. **Edit from a specific note:** In the score strip above the piano roll, lengths are on the top row and pitches directly below. Click either part of a note, then press `B` and enter its duration. The click selects the note without changing it. If you’re already in Rhythm mode, clicking selects the note directly.
- **Pitch Only:** To make a variation, duplicate `P1` into `P2`, then click `[Pitch Only]` in the score ribbon or press `Ctrl+U` on the melodic channel you want to change. Enter `1`–`7` to replace pitches one by one without changing start times, durations, rests, or velocity. It starts at the pattern’s first note (or a note you selected in the score), skips rests, and stops at the last note. Use `←` / `→` to select another note and click `[Pitch Only]` again (or press `Ctrl+U` or `Esc`) to return to Pitch mode. `Ctrl+Z` undoes a pitch edit.
- **Navigation, Transpose & Editing**:
  - **Mouse Wheel / Trackpad Scroll** (or `PageUp`/`PageDown` or right-edge `▲`/`▼`): Scroll visible Piano Roll octaves smoothly.
  - **`Option+↑` / `Option+↓`** (or top-bar `[-] KEY [+]`) : Live key modulation/transposition.
  - **`T`**: Tie (extend previous note) · **`Backspace`**: Erase last note · **`Z`/`C`**: Base octave down/up.
  - **Drum Pen (`CH4`)**: `1`–`7` or `K`ick, `S`nare, `C`lap, `T`om, `H`iHat, `O`penH, `L`aser, `X`Crash (`Shift+Letter` stacks).
  - **`Ctrl+M`**: MML Score Editor · **`V`**: Toggle PEN ↔ GRID mode · **`Ctrl+C` / `Ctrl+X` / `Ctrl+Q` / `[×]`**: Quit.

## Piano Roll and Channel Controls

- **Select a channel:** `F1` Lead, `F2` Harmony, `F3` Bass, `F4` Drums. `Tab` / `Shift+Tab` cycles forward or backward.
- **Edit the grid:** Press `V` to enter Grid mode. Move with the arrow keys; press `Enter` to add or remove a note, or `J` to preview the pitch without writing it. On a melodic channel, `,` / `.` shortens or lengthens the note under the cursor by one step (or changes the default length if the cell is empty). You can also left-click a grid cell to toggle a note or right-click to erase it.
- **Move a note:** Left-drag an existing note. Drag horizontally to change its start step, vertically to change its pitch (or drum lane), or diagonally to change both. Release to commit or press `Esc` to cancel. Length and velocity stay the same. A drop outside the pattern or over another note on the same voice is rejected. Use `Ctrl+Z` to undo.
- **Set the key and scale:** `Ctrl+K` opens the key/scale picker without transposing existing notes. `Ctrl+L` switches the piano roll between scale lock and all 12 semitones. With scale lock on, seven-note scales also show accidentals already written in the selected pattern and channel; unused out-of-scale pitches stay hidden. `Ctrl+G` shows or hides faint notes from the other melodic channels. In Grid mode, `Shift+↑` / `Shift+↓` transposes only the selected melodic channel in the current pattern by one semitone.
- **Listen to individual parts:** Click `[M]` to mute a channel or `[S]` to solo it. In Grid mode, `M` mutes and `S` solos the selected channel. `Ctrl+W` cycles patches (including drum kits on CH4); `Ctrl+D` cycles the pulse duty on CH1 or CH2.
- **Tempo and swing:** `(` / `)` changes the tempo by 4 BPM. Click `SWING` in the sidebar to cycle through the swing settings. Press `?` to open the in-app shortcut guide.

## Automatic Accompaniment and Arpeggios

- **Generate accompaniment notes — `F2` → `Ctrl+R`.** Pick a pattern with `[` / `]`, then select CH2 (HARMONY) and generate a riff. CHIP-1 writes eighth- or sixteenth-note arpeggios based on the song's key and scale; it doesn't analyze the lead melody to choose chords. Press `Space` to listen. **This replaces the notes on CH2 in the current pattern only.** Press `Ctrl+R` again for another take or `Ctrl+Z` to undo.
- **Arpeggiate existing notes — `Ctrl+W`.** Select CH1 (LEAD) or CH2 (HARMONY) and press `Ctrl+W` repeatedly to cycle the patch. `arp+` plays a major triad from each note (C → E → G); `arp-` plays a minor triad (C → E♭ → G). This changes playback for the whole channel without adding any notes to the piano roll. Try a long note to hear the effect clearly. On NES 2A03, the patch name includes `arp+` or `arp-`.

`Ctrl+R` also works on other channels: CH1 generates a lead riff, CH3 a bass line, and CH4 a drum groove. It replaces the selected channel’s notes in the current pattern.

To try generating accompaniment on a blank song, run `npm start -- --preset blank`, then press `F1`, type `a1235`, and press `F2` → `Ctrl+R` → `Space`.

## Patterns and Song Order

- **Playback:** `Space` plays or pauses. `Ctrl+P` switches between **Pattern** mode (loop the selected pattern) and **Song** mode (follow `ORDER`). `Ctrl+←` / `Ctrl+→` jumps to the previous or next slot in `ORDER`.
- **Manage patterns:** Use `[` / `]` to select a pattern to edit. Press `Ctrl+T` or click `[+]` next to `PATTERNS` to add a blank one. Use `[<]` / `[>]` to page through either row of the arranger. Selecting or creating a pattern does not by itself add it to `ORDER`.
- **Duplicate the previous bar:** When Pitch mode advances from `P1` to a blank `P2`, press `Ctrl+B` or click `[←+]` by `PATTERNS`. It copies all four channels from the immediately previous pattern and adds the destination to the end of `ORDER` if it isn’t already there and there’s room. It never overwrites a nonempty pattern. Drag notes in the copy to make a variation without changing the original. `Ctrl+Z` undoes the copy.
- **Reset a pattern:** Click `[↺]` next to `PATTERNS` for the selected pattern, or right-click its slot and choose **Clear all notes**. All four channels are cleared. The slot, its name, and every `ORDER` entry stay. Use `Ctrl+Z` to undo.
- **Delete a pattern:** Right-click its slot in `PATTERNS`, choose **Delete pattern…**, and confirm. Deleting `P5` makes the old `P6` the new `P5`. All occurrences of the deleted pattern are removed from `ORDER`; the remaining entries keep their relative order and are renumbered. If no entries remain, `ORDER` starts again with `P1`. At least one pattern must remain. Use `Ctrl+Z` to undo.
- **Arrange a song:** `Ctrl+A` appends the selected pattern to `ORDER` (up to 128 slots). Add a pattern more than once to repeat it. The `ORDER` buttons `[+]` / `[-]` append the selected pattern or remove the last slot. In Grid mode, `Shift+A` also removes the last slot; right-click an `ORDER` slot to remove that entry instead. Removing an entry does not delete its pattern.
- **Copy, clear, and undo:** In Grid mode, lowercase `c` copies all channels’ notes to the next pattern (wrapping to the first after the last), replacing the destination’s notes. `Shift+C` clears only the selected channel in the current pattern. Use `Ctrl+Z` to undo and `Ctrl+Y` to redo these edits.

## Saving, Safety & Limits

- **Open or rename a song:** `Ctrl+O` (or `[SONGS]`) lists presets, including Blank Canvas, and saved songs in `songs/`. `Ctrl+N` edits the song title.
- **Unsaved changes are never dropped silently**: quitting (or opening another song) with unsaved edits asks to *Save*, *Discard* or *Cancel*. Pressing `Ctrl+C` again inside that prompt force-quits, but writes a `songs/<title>-recovered.chip.json` copy first.
- **`Ctrl+S`** saves to `songs/<title>.chip.json` (Unicode titles are kept). Saving re-uses the original file if its name matches the song title and its contents haven’t changed since you opened or last saved it. If the file changed on disk or the name belongs to a different song, CHIP-1 saves to a free name like `<title>-2.chip.json` instead. Writes are atomic. WAV / Web Score exports replace the previous export of the same title and say so in the status bar.
- **Song files are treated as untrusted input**: `.chip.json` files are validated and clamped on load (unknown chips/scales, out-of-range notes, oversized files and control / bidi characters are rejected or stripped).
- **Up to 128 bars:** Each pattern is one four-beat bar; at 120 BPM, a three-minute song takes 90 `ORDER` slots. Pitch mode stops at the end of `P128`, and Rhythm mode refuses edits that would push notes past it. If `ORDER` is full, editing still works, but extra patterns will not be added to song playback until you free slots. Song files over the limits are rejected rather than trimmed. Older CHIP-1 versions may truncate arrangements saved with the higher limits.
- **MML editor** (`Ctrl+M`) opens the current pattern’s selected channel as text. For a melodic channel, try `o5 l8 c d e g` (octave 5, eighth notes); `r` is a rest and `&` ties lengths (for example, `c4&c16`). On CH4, enter space-separated drum steps: `k+h . h . s+h . h . k+h . h . s+h . o .` uses `+` to stack hits and `.` for a rest. `Enter` applies changes to the selected channel only; confirming unchanged text leaves the bar untouched.
- **Hardware panning**: Game Boy and YM2612 hard-pan a channel when its pan is beyond ±0.5 (as the real chips do); NES, SID and YM2413 are mono chips, so pan applies to the hybrid drum layer only.

## Exporting WAV and Web Scores

- **WAV — `Ctrl+E` or `[WAV]`:** Exports the selected pattern in Pattern mode or the full `ORDER` in Song mode. The TUI writes `exports/<title>.wav` in the current working directory.
- **Web Score — `Ctrl+F` or `[SCORE]`:** Always exports the full `ORDER` as a standalone VexFlow HTML file at `exports/<title>.score.html`, with chip audio embedded by default. The file works offline in a browser. Use the playback controls or click a bar to start there.
- **Web Score toolbar:** Switch between Paper and Neon, choose scale-degree or note-name labels, show or hide parts, and set the number of bars per line. Download the score as SVG or use the print button to print or save a PDF through the browser. Hiding parts changes the displayed score, not the embedded audio mix.

## Quick Start

Requires **Node.js 24+**.

```bash
npm install
npm start
```

On macOS, CHIP-1 tries to build its low-latency CoreAudio helper on first launch if `clang` is available. You can also build it yourself with `npm run build:audio`. If CoreAudio is unavailable, CHIP-1 tries `ffplay`, then `aplay` on Linux. Without an audio backend, CHIP-1 falls back to silent playback.

### CLI Options

```bash
node src/index.ts                                      # Start with Overworld Quest (NES 2A03)
node src/index.ts --preset c64                         # overworld | lullaby | neon | boss | c64 | blank
node src/index.ts --chip ym2413                        # nes | gameboy | ym2413 | sid | ym2612 | dsp
node src/index.ts songs/my-song.chip.json              # Open a saved song by path
node src/index.ts songs/my-song.chip.json --export-wav out.wav
node src/index.ts --export-score out.html --theme neon --no-audio
node src/index.ts --headless                           # Run without system audio
node src/index.ts --lang ko                            # Start with Korean interface text
node src/index.ts --help --lang ko                     # Show CLI help in Korean
```

CLI exports run without opening the TUI and use the full song order. `--theme` sets the starting Web Score theme (`paper` by default); `--no-audio` omits the embedded audio and playback controls.

### Interface Language

Click `[EN]` or `[KO]` next to **CHIP-1** (or press **F5**), then choose **English** or **Korean** (shown by its native name). The interface updates immediately, but the choice is not saved. Use `--lang en|ko` to choose the starting language for a run; otherwise the app starts in English.

The language affects CLI help and the TUI's composition controls, shortcut guide, and unsaved-changes prompt. Some other panels still use English. Song files and exported Web Scores are unchanged.

## Desktop App (Local Build)

The Electron app runs the same editor in an xterm.js window. It uses WebGL2 for rendering and falls back to the DOM renderer if WebGL2 is unavailable or the graphics context is lost. It does not launch a shell. On macOS, install the Xcode Command Line Tools on the **build machine** to compile the bundled CoreAudio helper.

```bash
npm ci
npm run desktop:dev       # open a development window
npm run desktop:package   # use the host platform and architecture
open out/CHIP-1-darwin-arm64/CHIP-1.app  # example on Apple Silicon
npm run desktop:make      # create an installer for the host, e.g. a DMG on macOS
```

The packaged app does not require a separate Node.js installation. It saves songs and exports in `CHIP-1` under your Documents folder. macOS packages include the CoreAudio helper; the desktop audio paths on Windows and Linux still rely on external players. The local build is not signed for public distribution or notarized. The GitHub desktop release workflow is disabled.

## Tests

```bash
npm test
npm run typecheck
npm run build        # compiles dist/ (used by the `chip-1` bin and `npm pack`)
```

## License

CHIP-1 is licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** — see [LICENSE](./LICENSE) for the full text.

- **Your Music Belongs 100% to You**: Songs (`.chip.json`), MML scores, and exported `.wav` audio created with CHIP-1 are **not** subject to the AGPL. Artists, musicians, YouTubers, and indie game developers are completely free to use their creations in personal or commercial projects without attribution or royalties.
- **Commercial / Dual Licensing**: If you wish to embed, modify, or host CHIP-1 inside a closed-source commercial application or proprietary web service (SaaS) without AGPL-3.0 source-disclosure obligations, please contact the author to arrange a commercial license.
- **Third-Party Components**: CHIP-1 depends on permissively licensed open-source packages (`tui` under `Apache-2.0`; `vexflow` under `MIT`; `tetorica-fm2612` runtime and its `ymfm`, MAME Game Boy, JSNES, and `chips/m6581` cores under `BSD-3-Clause`, `Apache-2.0`, and `zlib`).
