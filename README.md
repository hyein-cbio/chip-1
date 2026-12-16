# CHIP-1

**English** | [Korean](./README.ko.md)

**CHIP-1** is a keyboard-first, handwritten-score 8-bit chiptune TUI DAW built with [`vercel-labs/tui`](https://github.com/vercel-labs/tui) and real open-source hardware sound-chip emulators via [`tetorica-fm2612`](https://www.npmjs.com/package/tetorica-fm2612) (WASM).

![CHIP-1 overview: enter pitches first, then add rhythm and arrange patterns in the piano roll](https://raw.githubusercontent.com/hyein-cbio/chip-1/main/docs/assets/chip-1-overview.svg)

## Real Open-Source Hardware Sound Chips

Switch live between 12 sound engines (11 emulated chips and the built-in DSP) (`Ctrl+I`):

| Chip | Open-Source Core | Sound Character |
| --- | --- | --- |
| **NES 2A03 APU** | JSNES WASM (`Apache-2.0`) | Authentic Famicom/NES 2 Pulse (with `$4001=$08` low-octave support) + 4-bit Triangle + LFSR Noise |
| **Game Boy DMG APU** | MAME WASM (`BSD-3-Clause`) | 2 Pulse + 4-bit Wave RAM Bass + LFSR Noise |
| **Yamaha YM2413 OPLL** | `ymfm` WASM (`BSD-3-Clause`) | MSX / Master System / Famicom VRC7 2-Op FM (15 ROM Voices + Rhythm Drums) |
| **Commodore 64 SID 6581** | `chips/m6581` WASM (`zlib`) | 3-Voice Pulse/Saw/Tri + Resonant Analog Lowpass Filter |
| **Sega Genesis YM2612** | `ymfm` WASM (`BSD-3-Clause`) | Mega Drive 4-Op FM (`fm-lead`, `fm-bass`, `fm-electric-piano`, `four-op-brass`) |
| **Sega SN76489 PSG** (`segapsg`) | Tetorica Sega PSG WASM (`BSD-3-Clause`) | Master System square tones and noise, with Game Gear stereo routing |
| **AY-3-8910** (`ay8910`) | MAME WASM (`BSD-3-Clause`) | ZX Spectrum 128 / MSX / CPC square tones |
| **PC Engine HuC6280** (`huc6280`) | MAME WASM (`BSD-3-Clause`) | 32-sample, 5-bit stereo wavetables and noise |
| **AdLib YM3812 / OPL2** (`ym3812`) | `ymfm` WASM (`BSD-3-Clause`) | 2-operator mono FM |
| **Sound Blaster 16 YMF262 / OPL3** (`ymf262`) | `ymfm` WASM (`BSD-3-Clause`) | Stereo FM with 2- and 4-operator patches |
| **Sharp X68000 YM2151 / OPM** (`ym2151`) | `ymfm` WASM (`BSD-3-Clause`) | 4-operator stereo FM |
| **CHIP-1 Built-in DSP** | Pure TypeScript (`AGPL-3.0`) | Built-in zero-dependency PolyBLEP & LFSR hybrid synth |

These additions use CHIP-1’s existing three melodic tracks and one drum track, not the full hardware channel layouts. The Sega PSG and HuC6280 use chip noise for some percussion; other drum sounds use the built-in kit. Switching engines preserves the score and the chosen engine is saved in the song.

## Handwritten 2-Pass Score Workflow (`Pitch Mode` → `Rhythm Mode`)

Write melodies the way you hum or jot them down on paper using **relative scale degrees (`1–7`)**, **`0` Rest**, **left-hand home-row durations (`q a s d f`)**, and a dedicated **2-pass Pitch → Rhythm** editor:

- **`1 2 3 4 5 6 7`**: Relative scale degrees (Do Re Mi Fa Sol La Ti) — `8/9` are unused; **`0`** inserts a rest.
- **`Shift + 1..7` (`! @ # $ % ^ &`)**: Sharp (`♯`, e.g., `Shift+4` = `4♯`).
- **`Option + 1..7` (`alt+1..7` or macOS `¡ ™ £ ¢ ∞ § ¶`)**: Flat (`♭`, e.g., `Option+6` = `6♭`).
- **Pitch entry by channel (F7)**:
  - **CH1 Lead and CH2 Harmony — Nearest**: Choose the closest pitch within ±6 semitones, going up on ties. From C5, `1515` gives C5 G4 C5 G4.
  - **CH3 Bass — Octave**: Stay in the current tonic-to-seventh register. From C2, `1515` alternates the root and fifth above it: C2 G2 C2 G2.
  - **↑ / ↓ (or w / x)**: In Nearest, force the next note upward or downward. In Octave, shift the register up or down one octave until the next arrow. Example: `1 ↑ 5 1 ↓ 5` → C2 G3 C3 G2.
  - **= (or e)**: Follow the current mode’s default rule without forcing a direction.
  - The score marks exceptions with **↗ ↘** (Nearest) or **↑ ↓** (Octave). The piano roll’s left column shows only the pitches you can enter next. Arrows appear there only while a direction is selected.
  - **F7** switches only the current channel for this session. Existing notes stay unchanged. All examples above are in C major.
  - **`Shift+↑` (`W`) / `Shift+↓` (`X`) / `Shift+E`**: Re-apply direction to the note you just wrote.
- **Left-Hand Durations (`q a s d f`)**:
  - **`f`** = 4 beats (◉), **`d`** = 2 beats (○), **`s`** = 1 beat (♩), **`a`** = 1/2 beat (♪), **`q`** = 1/4 beat (♬).
  - **We designed these keys around your left hand.** Play `a s d f` from pinky to index finger on the home row.
    Each key doubles the duration. For a shorter note, reach just above `a` to `q`.
  - `q` = **Q**uarter · `a` = **A**nd · `s` = **S**ingle · `d` = **D**ouble · `f` = **F**ull
  - Why **And**? Count “one **and** two **and** three **and** four **and**.” Each **and** falls halfway between beats.
  - **Dotted (`×1.5`)**: **`Option + f/d/s/a/q`** OR **`Shift + F/D/S/A/Q`** (or **`.`**).
- **`B` — 2-Pass Rhythm Mode (Pitch Mode ↔ Rhythm Mode)**:
  1. Type notes and rests quickly in Pitch Mode (e.g., `17654321` or `12305`).
  2. Press **`B`** to start Rhythm mode at the beginning of the selected pattern. If there’s nothing to edit in that pattern, select one with notes first. Each duration key (`s`, `Option+a`, `q`, `Shift+S`, `d`…) or click on a duration button sets the current item’s length and advances to the next. Right-click a duration button for its dotted value. Shorter durations pull later notes forward and longer ones push them back, even across patterns. Existing rests are preserved unless you edit their lengths. If the phrase spans multiple patterns, CHIP-1 switches to Song mode so you can hear it across pattern boundaries. Notes move through the pattern bank in order (P1, P2, P3…), and a pattern the phrase flows into is appended to `ORDER` if it was not there; remove an unwanted slot by hand.
  3. Use `←` / `→` to move between notes and rests, `Home` / `End` to jump to the first or last item, and `0` to insert a rest before the current item. Press `B` again to return to Pitch mode.
  4. **Start the rhythm pass from a specific note:** Click the note, then press `B` to start from there. If you’re already in Rhythm mode, click the note, then press `Esc` to return to the pass at that note.
- **Edit just one note:** Click a melodic note in the piano roll or either row of the score strip. Without changing modes, press `1`–`7` to change its pitch (`Shift` raises, `Option` lowers), `q/a/s/d/f` to set its length (`Shift` or `Option` for dotted), or `0` to silence it and clear the selection. The duration buttons also edit just the selected note. Lengthening past another note, a triplet, or the pattern boundary is rejected. Other notes and `ORDER` stay put. Use `Esc` to deselect or `Ctrl+Z` to undo. In **Pitch Only**, clicking instead picks where to continue the sequential pitch pass.
- **Triplets:** In Pitch mode, type `103` (degree 1, rest, degree 3), then press `B`, `{`, `s`. This groups the next three rhythm items into one beat; `q/a/s/d/f` set the total span. Click a slot in the score strip or the numbered piano-roll ruler. Use `←/→` to select a slot, `1–7` to change pitch, `0` for a rest, and `&` to tie it to the preceding slot of the same pitch. `Shift+←/→` moves the whole group; `Delete` removes it; `Esc` clears the selection. Groups are melodic only and cannot overlap or cross a bar line.
- **Pitch Only:** To make a variation, duplicate `P1` into `P2`, then click `[Pitch Only]` in the score ribbon or press `Ctrl+U` on the melodic channel you want to change. Enter `1`–`7` to replace pitches one by one without changing start times, durations, rests, or velocity. It starts at the pattern’s first note (or a note you selected in the score), skips rests, and stops at the last note. Use `←` / `→` to select another note and click `[Pitch Only]` again (or press `Ctrl+U` or `Esc`) to return to Pitch mode. `Ctrl+Z` undoes a pitch edit.
- **Navigation, Transpose & Editing**:
  - **Mouse Wheel / Trackpad Scroll** (or `PageUp`/`PageDown` or right-edge `▲`/`▼`): Scroll visible Piano Roll octaves smoothly.
  - **`Option+↑` / `Option+↓`** (or top-bar `[-] KEY [+]`) : Live key modulation/transposition.
  - **`T`**: Tie (extend previous note) · **`Backspace`**: Erase last note · **`Z`/`C`**: Base octave down/up.
  - **Drum Pen (`CH4`)**: `1`–`7` or `K`ick, `S`nare, `C`lap, `T`om, `H`iHat, `O`penH, `L`aser, `X`Crash (`Shift+Letter` stacks).
  - **`Ctrl+M`**: MML Score Editor · **`V`**: Toggle PEN ↔ GRID mode · **`Ctrl+C` / `Ctrl+X` / `Ctrl+Q` / `[×]`**: Quit.

## Piano Roll and Channel Controls

- **Select a channel:** Click its header in the mixer, or use `F1` Lead, `F2` Harmony, `F3` Bass, and `F4` Drums. `Tab` / `Shift+Tab` cycles forward or backward.
- **Edit the grid:** Press `V` to enter Grid mode. Move with the arrow keys; press `Enter` to add or remove a note, or `J` to preview the pitch without writing it. On a melodic channel, `,` / `.` shortens or lengthens the note under the cursor by one step (or changes the default length if the cell is empty). Left-click an empty cell to add a note, or an existing melodic note to select it. Right-click to erase a note. Left-clicking a drum hit still toggles it off.
- **Move a note:** Left-drag an existing note. Drag horizontally to change its start step, vertically to change its pitch (or drum lane), or diagonally to change both. Release to commit or press `Esc` to cancel. Length and velocity stay the same. A drop outside the pattern or over another note on the same voice is rejected. Use `Ctrl+Z` to undo.
- **Set the key and scale:** `Ctrl+K` opens the key/scale picker without transposing existing notes. `Ctrl+L` switches the piano roll between scale lock and all 12 semitones. With scale lock on, seven-note scales also show accidentals already written in the selected pattern and channel; unused out-of-scale pitches stay hidden. `Ctrl+G` shows or hides faint notes from the other melodic channels. In Grid mode, `Shift+↑` / `Shift+↓` transposes only the selected melodic channel in the current pattern by one semitone.
- **Listen to individual parts:** Click `[M]` to mute a channel or `[S]` to solo it. In Grid mode, `M` mutes and `S` solos the selected channel. `Ctrl+W` cycles patches (including drum kits on CH4); `Ctrl+D` cycles the pulse duty on CH1 or CH2.
- **Tempo and swing:** `(` / `)` changes the tempo by 4 BPM. Click or drag the sidebar’s `SWING` slider to select 0%, 4%, 8%, 14%, or 20%. Press `?` to open the in-app shortcut guide.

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

- **Open or rename a song:** `Ctrl+O` (or `[SONGS]`) groups built-in presets (including Blank Canvas) and saved songs from `songs/`. Use `←` / `→` to fold or open groups and `Enter` on a song to load it. `Ctrl+N` edits the song title.
- **Unsaved changes are never dropped silently**: quitting (or opening another song) with unsaved edits asks to *Save*, *Discard* or *Cancel*. Pressing `Ctrl+C` again inside that prompt force-quits, but writes a `songs/<title>-recovered.chip.json` copy first. The editor writes the same recovery copy when a signal ends it (for example, when its terminal closes) or when it crashes.
- **`Ctrl+S`** saves to `songs/<title>.chip.json` (Unicode titles are kept). Saving re-uses the original file if its name matches the song title and its contents haven’t changed since you opened or last saved it. If the file changed on disk or the name belongs to a different song, CHIP-1 saves to a free name like `<title>-2.chip.json` instead. A song opened from another folder is saved to `songs/` as well; the status bar shows the saved path and says the opened file was not changed. Writes are atomic. WAV, Web Score, and MIDI exports replace the previous export of the same title and say so in the status bar.
- **Song files are treated as untrusted input**: `.chip.json` files are validated and clamped on load (unknown chips/scales, out-of-range notes, oversized files and control / bidi characters are rejected or stripped).
- **Up to 128 bars:** Each pattern is one four-beat bar; at 120 BPM, a three-minute song takes 90 `ORDER` slots. Pitch mode stops at the end of `P128`, and Rhythm mode refuses edits that would push notes past it. If `ORDER` is full, editing still works, but extra patterns will not be added to song playback until you free slots. Song files over the limits are rejected rather than trimmed. Older CHIP-1 versions may truncate arrangements saved with the higher limits.
- **Triplet files and exports:** Songs with triplets save as `.chip.json` version 2; songs without them still save as version 1. WAV and MIDI preserve triplet timing, rests, and ties. Web Score export rejects songs with scheduled triplets, and MML neither accepts triplet notation nor opens channels containing groups. Neither path silently drops or rounds them.
- **MML editor** (`Ctrl+M`) opens the current pattern’s selected channel as text. For a melodic channel, try `o5 l8 c d e g` (octave 5, eighth notes); `r` is a rest and `&` ties lengths (for example, `c4&c16`). On CH4, enter space-separated drum steps: `k+h . h . s+h . h . k+h . h . s+h . o .` uses `+` to stack hits and `.` for a rest. `Enter` applies changes to the selected channel only; confirming unchanged text leaves the bar untouched. If the text contains characters CHIP-1 does not understand, or music past the end of the bar, the status bar lists what was left out.
- **Hardware panning**: Game Boy and YM2612 hard-pan a channel when its pan is beyond ±0.5 (as the real chips do); NES, SID and YM2413 are mono chips, so pan applies to the hybrid drum layer only.

## Exporting WAV, Web Score, and MIDI

- **WAV — `Ctrl+E` or `[WAV]`:** Exports the selected pattern in Pattern mode or the full `ORDER` in Song mode. The TUI writes `exports/<title>.wav` in the current working directory.
- **Web Score — `Ctrl+F` or `[SCORE]`:** Always exports the full `ORDER` as a standalone VexFlow HTML file at `exports/<title>.score.html`, with chip audio embedded by default. The file works offline in a browser. Use the playback controls or click a bar to start there.
- **MIDI — `F6` or `[MIDI]`:** Exports the full `ORDER` as `exports/<title>.mid` (Standard MIDI File Type 1). Tempo and 4/4 meter accompany the four editable tracks. Swing, triplets, ties, and note velocity are preserved; CHIP-1's chip sounds and mixer settings (including mute and solo) are not. Drums use General MIDI channel 10; Laser is represented by a vibraslap (note 58). Import MIDI into a DAW to edit the notes, or use WAV to keep the original rendered sound.
- **Web Score toolbar:** Switch between Paper and Neon, choose scale-degree or note-name labels, show or hide parts, and set the number of bars per line. Download the score as SVG or use the print button to print or save a PDF through the browser. Hiding parts changes the displayed score, not the embedded audio mix.

## Quick Start

Requires **Node.js 24+**.

```bash
npm install
npm start
```

On macOS, CHIP-1 builds its low-latency CoreAudio helper in the background on first launch if the Xcode Command Line Tools are installed (it never opens Apple's install prompt). The helper is kept in `~/Library/Caches/chip-1/` under a hash of its source, so an update rebuilds it and the package folder is never written. You can also build it ahead of time with `npm run build:audio`. If CoreAudio is unavailable, CHIP-1 tries `ffplay`, then `aplay` on Linux. Without an audio backend, CHIP-1 falls back to silent playback.

### CLI Options

```bash
node src/index.ts                                      # Start with Overworld Quest (NES 2A03)
node src/index.ts --preset c64                         # overworld | lullaby | neon | boss | c64 | blank
node src/index.ts --preset neon --chip ym2151          # Try X68000 FM; --help lists all engine IDs
node src/index.ts songs/my-song.chip.json              # Open a saved song by path
node src/index.ts songs/my-song.chip.json --export-wav out.wav
node src/index.ts --export-score out.html --theme neon --no-audio
node src/index.ts songs/my-song.chip.json --export-midi out.mid
node src/index.ts --headless                           # Run without system audio
node src/index.ts --lang ko                            # Start with Korean interface text
node src/index.ts --help --lang ko                     # Show CLI help in Korean
```

CLI exports run without opening the TUI and use the full song order. `--theme` sets the starting Web Score theme (`paper` by default); `--no-audio` omits the embedded audio and playback controls. `--export-wav`, `--export-score`, and `--export-midi` can be combined with distinct output paths, and options also accept the `--option=value` form. Unknown options, missing values, invalid IDs, and options that would not apply (for example, `--theme` without `--export-score`) stop with an error instead of being ignored. Exports never overwrite the song being exported or any `.chip.json` file.

### Interface Language

Click `[EN]` or `[KO]` next to **CHIP-1** (or press **F5**), then choose **English** or **Korean** (shown by its native name). The interface updates immediately, but the choice is not saved. Use `--lang en|ko` to choose the starting language for a run; otherwise the app starts in English.

The language affects CLI help and messages, the TUI's composition controls, shortcut guide, status bar messages, and unsaved-changes prompt. Some other panels still use English. Song files, exported Web Scores, and MIDI files are unchanged.

## Desktop App (Local Build)

The Electron app runs the same editor in an xterm.js window. It uses WebGL2 for rendering and falls back to the DOM renderer if WebGL2 is unavailable or the graphics context is lost. It does not launch a shell. On macOS, install the Xcode Command Line Tools on the **build machine** to compile the bundled CoreAudio helper.

```bash
npm ci
npm run desktop:dev       # open a development window
npm run desktop:package   # use the host platform and architecture
open out/CHIP-1-darwin-arm64/CHIP-1.app  # example on Apple Silicon
npm run desktop:make      # create an installer for the host, e.g. a DMG on macOS
```

The packaged app does not require a separate Node.js installation. It saves songs and exports in `CHIP-1` under your Documents folder. macOS packages include the CoreAudio helper; the desktop audio paths on Windows and Linux still rely on external players. The installers are not signed for public distribution or notarized.

### Manual desktop releases

The [Desktop Release workflow](.github/workflows/desktop-release.yml) runs only on manual dispatch. Pushing a branch or tag does not build or publish a release. Once the workflow is on the default branch, push a `vMAJOR.MINOR.PATCH` tag for the commit whose `package.json` contains that version. Then open **Actions → Desktop Release → Run workflow**, enter the tag, and leave **Publish immediately** unchecked to create a draft. With the GitHub CLI, the equivalent is:

```bash
gh workflow run desktop-release.yml -f tag=v0.1.0 -f publish=false
```

All four builds must pass type checking and tests before the workflow creates the GitHub Release. The installers are Windows x64 (`.exe`), macOS Apple Silicon (`.dmg`), macOS Intel (`.dmg`), and Debian/Ubuntu Linux x64 (`.deb`). Review and publish the draft in GitHub Releases, or select **Publish immediately** when starting the workflow to skip the draft. The workflow does not replace an existing release for the same tag.

## MCP editing (macOS and Linux)

**Breaking change in 0.1.1:** `put_triplet` without `pitchMode` now uses `nearest` for lead and harmony instead of the old fixed-octave
rule. The same request can produce different MIDI pitches or fail with `INVALID_INPUT` if a pitch falls outside the MIDI range. Bass still
defaults to `octave`. This change does not rewrite saved songs or change edits that specify absolute MIDI pitches.

To replay an older `put_triplet` with the same pitches, add `"pitchMode":"octave"` to that operation. For example, in C major at octave 4,
lead `s{1 7 1}` changes from `[60, 71, 60]` to `[60, 59, 60]` with the new default; `"pitchMode":"octave"` preserves `[60, 71, 60]`.
Run the bridge and editor from the same CHIP-1 version. Clients that also support 0.1.0 should check `tools/list` for `pitchMode` support
before sending the field; 0.1.0 rejects it.

MCP is off by default. Start the editor with a session name, then configure your MCP client to launch a separate stdio bridge with that same name:

```bash
npm run build
npm start -- --preset neon --mcp-session studio
```

Example client configuration (replace the path with your absolute checkout path):

```json
{
  "mcpServers": {
    "chip-1": {
      "command": "node",
      "args": ["/absolute/path/to/chip-1/dist/index.js", "mcp", "--session", "studio"]
    }
  }
}
```

An installed CLI can use `chip-1 mcp --session studio` instead. For the Electron development app, use `npm run desktop:dev -- --mcp-session=studio`; for a packaged macOS app, launch it with `open -a /path/to/CHIP-1.app --args --mcp-session=studio`.

- **Arrange bars:** “Make this Blank Canvas four bars long.” `preview_edit` can append empty bars or repeat an existing bar in playback ORDER without overwriting unused patterns.
- **Edit one note or several:** “Raise the score note I just clicked by a semitone, and shorten the next note.” `get_song_context` reads the actual score selection and cursor, and `preview_edit` batches changes. Bars follow playback order; choose an occurrence explicitly if the selected pattern repeats. By default, editing that bar leaves the other occurrences alone.
- **Relative pitches:** MCP defaults to `nearest` for lead/harmony and `octave` for bass. Override each operation with `"pitchMode":"nearest"` or `"pitchMode":"octave"` independently of F7 in the TUI.
  - In `replace_notes`, melodic notes accept `"pitch":{"degree":5,"relation":"up","accidental":0}` instead of MIDI. Notes resolve in step order from the previous pitch. The first note defaults to octave 4. Set `pitch.octave` (1–7) to reset the reference at any note. Drums still require lane IDs.
  - Use `degree` 1–7, `accidental` -1/0/+1 (default 0), and `relation` auto (default)/up/down/same. For `edit_note` and `edit_triplet_slot`, use the same object in `set.relative` instead of `set.pitchMidi` to work from the edited pitch. Each `put_triplet` starts fresh and accepts e.g. `"relations":["auto","up","auto"]` in slot order, including rests.
- **Edit triplets:** Use `put_triplet` in `preview_edit` with a position and notation such as `s{1 0 3}` or `s{1&1 3}`. Read `groupRef` and `slotRef` from `get_notes`, then use `resize_triplet`, `remove_triplet`, or `edit_triplet_slot`. References are scoped to the current song and revision; repeated patterns default to the targeted occurrence.
- **Add an accompaniment:** “Add a tense, sparse bass to bars 5–8; preserve the lead and resolve at the end.” The client interprets the prompt; `propose_accompaniment` can stage a monophonic harmony, bass, or both without a separate analysis call. `analyze_harmony` on its own only reads. No API key is required in CHIP-1.
- **Review, listen, and approve:** The approval dialog shows ORDER before and after and lets you expand any changed bar to inspect individual notes. The client can page through the same changes with `get_preview_details`. With normal playback stopped and audio available, audition the original and proposed versions. The proposed playback must start for that exact preview before approval can be requested. Applying it makes one Undo step and never auto-saves.

The bridge only forwards requests over a private same-user socket. If an editor was killed and left that socket behind, the next editor with the same session name removes it. The bridge does not load the editor or audio engine. It does not open an HTTP server or expose arbitrary file or shell access. Start it only for clients you trust with the open song. Windows MCP is not supported yet. See the [tool contracts](https://github.com/hyein-cbio/chip-1/blob/main/ROADMAP.md#mcp-editing) for the first version's scope.

## Roadmap

See the [roadmap](https://github.com/hyein-cbio/chip-1/blob/main/ROADMAP.md) for deferred sound engines and MCP follow-ups.

## Tests

```bash
npm test
npm run typecheck
npm run build        # compiles dist/ (used by the `chip-1` bin and `npm pack`)
```

## License

CHIP-1 is licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** — see [LICENSE](./LICENSE) for the full text.

- **Your Music Belongs 100% to You**: Songs (`.chip.json`), MML scores, and exported `.wav` audio and `.mid` tracks created with CHIP-1 are **not** subject to the AGPL. Artists, musicians, YouTubers, and indie game developers are completely free to use their creations in personal or commercial projects without attribution or royalties.
- **Commercial / Dual Licensing**: If you wish to embed, modify, or host CHIP-1 inside a closed-source commercial application or proprietary web service (SaaS) without AGPL-3.0 source-disclosure obligations, please contact the author to arrange a commercial license.
- **Third-Party Components**: See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for sound core credits and license locations. [ChipTune Studio](https://github.com/djgene01/ChipTuneStudio) (MIT) was a reference for which chips to support; no code, songs, or samples were copied from it.
