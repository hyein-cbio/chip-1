# CHIP-1 roadmap

These proposals are not release commitments. See the [README](./README.md) for current features.

## Next feature proposals

1. **Per-channel WAV stems (CLI first).** Add `--export-stems <dir>` to render the full `ORDER` as `lead.wav`, `harmony.wav`, `bass.wav`, and `drums.wav` using the song's chip sounds. Give all four files the same start and length, including leading rests. Importing them at the same DAW position should put a bass that rests for the first bar on the downbeat of bar 2, even if the lead stem is muted or replaced.
2. **Triplets in Web Score.** Show the three slots as one triplet group in the HTML score. In `s{1 0 3}`, show a rest in the middle slot and start the last note two thirds of a beat in. In `s{1&1 3}`, show the tie across the first two slots so the notation matches the single sustained attack in playback.
3. **A–B playback loop.** Let the editor repeat an inclusive range such as playback bars 5–8 while the user edits. Address occurrences in `ORDER`, not pattern numbers: after bar 8, return to bar 5 even if its pattern is reused elsewhere. Keep the range in editor state; setting or clearing it must not change `ORDER`, mark the song dirty, or affect exports.

## Three projects, one repository

Keep three independently usable components in this repo. Start with a shared score model and `src/notation/` and `src/theory/` modules. Extract npm packages only when their APIs stabilize.

- **Notation:** Parse and serialize the same compact score people type and agents edit. No editor or sound engine dependency.
- **Theory and lint:** Analyze structured scores without audio, AI, or a finished notation parser. Start with CHIP-1 tracks as voices; consider MIDI and MusicXML adapters later.
- **DAW:** Share editing, playback, and export operations across the terminal, desktop, CLI, and MCP. Keep the full manual workflow usable without AI.

## CHIP-1 Notation

- **Basic melody:** One ASCII byte per attribute, two per note given a key and starting octave. In `pitch: 1616717535` and `rhythm: Aqaaqqqqaa`, matching indices describe the same event. Keep `0` for rests, `%` for raised degree 5, and uppercase for dotted values (`Shift+A` → `A`, not `a.`). Validate event counts and bar fit; allow independent pitch or rhythm replacement.
- **Lossless extensions:** Specify accidentals, octave anchors, direction, ties, and triplets separately from the fixed-width core. Preserve spelling as well as sounding pitch (C♯ ≠ D♭). Test score → text → score, including `7 → 3` in E♭ major: D5 can lead to G5 or G4. Changing only that octave must leave every other note intact.
- **Motif operations:** Support copy, delay, chromatic vs. diatonic transposition, inversion, retrograde, augmentation, and diminution. Test canon and fugue entries by copying a subject to CH2 a perfect fourth higher and two beats later. Check range and collisions; preserve CH1 and the original rhythm.

### Source maps and Markdown scores

- **Map both ways:** During parsing, link each note or rest to its pitch and rhythm source ranges. Selecting either range, a score symbol, or a piano-roll note should highlight the others. Use the same mapping for lint diagnostics and revision-scoped MCP references. Test accidentals, ties, triplet slots, and repeated `ORDER` entries.
- **Markdown preview:** Prototype fenced `chip1` blocks with key, tempo, and two-pass notation. Keep the rendered score visible while typing, highlight the cursor or selection, and audition the block locally. Reuse the notation library across editor plugins.
- **Reference:** [Fresh PR #3990](https://github.com/sinelaw/fresh/pull/3990) tracks ABC source ranges through LilyPond conversion. If print-quality export warrants LilyPond, benchmark a persistent renderer against cold starts. Report unsupported notation rather than silently skipping it.

### Formal verification

**The selection of proof obligations is itself a design decision.**

Formal verification is reserved for properties that define the essential guarantees of the notation and its lossless transformations. We do not pursue proof coverage as a metric.

## Reuse existing score and analysis libraries first

- **Score interchange:** Keep `Song` as the editing model. Before building a new intermediate representation or converters, prototype a headless adapter to [@webmusic/score](https://github.com/koperative-lab/WebMusic) for MIDI, MusicXML, and ABC. Track [MNX](https://mnx.formats.music/docs/) as an interchange option. Keep input intent, pattern identity, `ORDER`, and chip settings in CHIP-1 when a format cannot express them.
- **Conversion contract:** Version the grammar and pitch/rhythm semantics independently of the TypeScript implementation. Test round trips at three levels: original text, written notation, and sounding events. Include enharmonic spellings, exact fractional timing, ties, triplets, and repeated patterns. Report losses or reject them in strict mode; never silently round or drop notes.
- **Adoption gate:** Verify published versions on headless Node.js, licensing and notices, bundle size, and performance on 128 bars. Keep vendor types behind adapters and implement only the gaps that matter to CHIP-1.

## TypeScript music theory and lint

- **Analysis engine:** Evaluate [libcantus](https://github.com/libraz/libcantus) for harmony, part-writing, and counterpoint before porting algorithms. Compare against hand-written expectations and [music21](https://music21.org/) fixtures offline; document differences in rule definitions. Keep Python out of the runtime. Consider [music21j](https://github.com/cuthbertLab/music21j) and [Tonal](https://github.com/tonaljs/tonal) for gaps.
- **Analysis:** Build from spelled pitches, intervals, scales, and exact durations to key detection, chords, inversions, Roman numerals, and voice leading. Align simultaneous voices across unequal rhythms, rests, ties, triplets, and `ORDER` boundaries. Report uncertain harmonic interpretations as such.
- **Diagnostics:** Reuse structural checks for invalid timing, overlaps, and chip ranges. Add opt-in style profiles for parallel or hidden fifths/octaves, crossing, spacing, doubling, leaps, and unresolved leading tones or sevenths. Distinguish observations from violations: C5–B4–C5 in E♭ major can be a chromatic neighbor. Explain and suggest; never auto-correct musical choices.
- **Interfaces:** Share rule IDs, severity, bar/beat, voices, and note references across a proposed `chip-1 check`, editor highlights, and MCP `lint_score`. Let agents check and revise a preview before approval. Later report motif similarity, contour, density, rhythmic independence, and harmonic rhythm separately from lint.

## Deferred sound engines

| Engine | Reference source | Source license | Work needed before adding it |
| --- | --- | --- | --- |
| Famicom / Konami VRC6 | ChipTune Studio [`Vrc6Pulse` and `Vrc6Saw`][cts-vrc6] | [MIT][cts-license] | Add the two pulse voices and stepped saw voice. If the mode also plays the NES APU, define how the expansion and base voices fit the editor's tracks; do not label a VRC6-only mode as full NES + VRC6. |
| Atari 2600 / TIA | ChipTune Studio [`Tia` voice][cts-tia] | [MIT][cts-license] | Add a TIA core and define how two hardware voices, mode-dependent tuning, and noise map to CHIP-1 notes and tracks. |
| Super Nintendo / SPC700 + S-DSP | [Upstream `snes_spc`][snes-upstream] and [Tetorica's WASM adaptation and rebuild notes][snes-adaptation]. For comparison, ChipTune Studio's [SNES sample voice][cts-snes] and [echo][cts-echo] approximate the sound without emulating the chip. | `snes_spc`: [LGPL-2.1-or-later][snes-license]; ChipTune Studio reference: [MIT][cts-license] | Add BRR sample instruments, loops, and echo. Before enabling the optional Tetorica core, review its LGPL distribution requirements for the targets that ship it. |
| Amiga / Paula | ChipTune Studio [`SampleVoice`, Amiga mode][cts-paula] | [MIT][cts-license] | Add pitched 8-bit PCM sample instruments and define sample storage and voice playback. |

These links are references and implementation candidates, not code selected for inclusion. ChipTune Studio's voices are sound approximations, not cycle-accurate emulators. If code is ported, retain the copyright and license notices for the specific source used.

[cts-license]: https://github.com/djgene01/ChipTuneStudio/blob/8a9fcb995c1212bb02f0f79590cc968e89c52a76/LICENSE
[cts-vrc6]: https://github.com/djgene01/ChipTuneStudio/blob/8a9fcb995c1212bb02f0f79590cc968e89c52a76/src/ChipTuneStudio.Core/Chips.cs#L120-L136
[cts-tia]: https://github.com/djgene01/ChipTuneStudio/blob/8a9fcb995c1212bb02f0f79590cc968e89c52a76/src/ChipTuneStudio.Core/Chips.cs#L193-L213
[cts-snes]: https://github.com/djgene01/ChipTuneStudio/blob/8a9fcb995c1212bb02f0f79590cc968e89c52a76/src/ChipTuneStudio.Core/Voices.cs#L387-L394
[cts-echo]: https://github.com/djgene01/ChipTuneStudio/blob/8a9fcb995c1212bb02f0f79590cc968e89c52a76/src/ChipTuneStudio.Core/Renderer.cs#L454-L471
[cts-paula]: https://github.com/djgene01/ChipTuneStudio/blob/8a9fcb995c1212bb02f0f79590cc968e89c52a76/src/ChipTuneStudio.Core/Voices.cs#L395-L403
[snes-upstream]: https://github.com/blarggs-audio-libraries/snes_spc/tree/ec8ee2bbe30451614c1d02a83f7af1c97d497d45
[snes-adaptation]: https://unpkg.com/tetorica-fm2612@0.2.49/sources/SNES-SPC.md
[snes-license]: https://unpkg.com/tetorica-fm2612@0.2.49/licenses/snes-spc/LICENSE

## Instrument expansion

Use [Walzer][walzer] as a reference for expanding CHIP-1 beyond chip voices while keeping the existing chip modes and CHIP-1's AGPL-3.0-only license unchanged. Walzer's [original code is MIT-licensed][walzer-license]; its [sound catalog has separate terms for third-party assets][walzer-sounds].

- **Start with synthesized instruments:** Add a small set of presets using CHIP-1's own synthesis where possible. Evaluate Walzer's pulse, FM, and additive sounds as references before taking on a new engine or sample pack.
- **Pilot sampled instruments:** Evaluate a small CC0 set from the Versilian Community Sample Library, such as grand piano, marimba, and timpani. Check that the instruments fit the existing track model and play back consistently in the editors and WAV export before expanding the catalog.
- **Verify rights before shipping:** Record the pinned source and license for each reused code component, dependency, and sample or soundfont. Keep the applicable copyright and license notices with distributable builds and document them in [Third-party notices](./THIRD_PARTY_NOTICES.md). Exclude packs without verified redistribution rights, including Walzer's opt-in Dirt-Samples and drum-machine packs, from bundled instruments and built-in downloads.

[walzer]: https://github.com/DominikScholz/walzer
[walzer-license]: https://github.com/DominikScholz/walzer/blob/0409ec4b27f51588e89616562bce947a7a8c5905/LICENSE
[walzer-sounds]: https://github.com/DominikScholz/walzer/blob/0409ec4b27f51588e89616562bce947a7a8c5905/docs/LICENSING.md

## Hardware MIDI input

- **MIDI piano keyboards:** Select a USB-MIDI input device. Start with live audition on the selected track and step entry at the score cursor. Keep audition separate from recording so playing a keyboard does not change the score until recording is armed.
- **Novation Launchpad and similar MIDI pad grids:** Map pads to drum lanes and pattern steps for finger drumming and step sequencing. Verify mappings on specific Launchpad models before claiming support; consider pad LED feedback after basic input works.
- **Follow-ups:** Add quantized real-time recording, configurable pad mappings, and velocity handling where the selected sound engine supports it. Keep recorded notes in the existing song format and respect the melodic tracks’ monophonic limits.

### MIDI backends to evaluate

- **Node TUI (no GUI):** Plain Node.js does not expose OS MIDI ports. Evaluate [`@julusian/midi`](https://github.com/julusian/node-midi) (native RtMidi bindings, with prebuilt binaries on common platforms) and [`JZZ`](https://github.com/jazz-soft/JZZ) (a shared JavaScript API for browsers and Node; its Node hardware backend uses `jazz-midi`). Verify device discovery, hot-plug behavior, and packaging on the supported Node/OS targets. The terminal editor should not need to launch a browser or Electron to receive MIDI.
- **Browser / Electron:** Evaluate [Web MIDI (`navigator.requestMIDIAccess()`)](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess) in the trusted renderer. No separate MIDI window is needed, but the API requires a supported browser environment, a secure context, and user permission. CHIP-1 currently denies renderer permission requests; grant only the needed MIDI permission to the trusted app origin, without SysEx by default. Do not assume headless browser access works on every target.
- **Vercel TUI `scriptc`:** Compatibility with these Node native add-ons is unverified. Keep the MIDI adapter separate from the editor and test it in a native build before promising support; consider a small MIDI helper process if direct loading does not work.

## Terminal editor follow-ups

- Reserve single keys for frequent edits. Use a searchable command palette and a conductor table (bar, meter, tempo, key) for occasional changes. Prefer numeric events in the TUI; leave detailed waveform, automation curve, and engraving work to graphical views.
- Verify terminal suspend/resume and keyboard and mouse input after resume where job control is supported.
- Evaluate a BPM slider without changing tempo shortcuts. Editable channel volume is a separate feature.
- Try `drawHelp` for one-line hints and adaptive `split`/`align` for dialogs. Preserve the full Help dialog, confirmation defaults, drag gestures, and right-click actions.
- Evaluate `scriptc` separately. Keep `tui/agent` optional and limited to UI inspection and smoke tests; use [MCP](#mcp-editing) for song edits.

## Triplet notation

Add lossless triplet support to MML and [Web Score](#next-feature-proposals). Preserve rests, ties, and exact timing as defined in the [triplet specification (Korean)](./docs/chip-1-triplet-notation-and-mcp-spec.md).

## Long-term score model: key, meter, and tempo

Extend the score model beyond the current `rootNote`, `scale`, and `bpm` fields. This is a separate long-term goal, not a prerequisite for triplet support.

- **Resolution first:** Separate score time from the default four grid cells per quarter. Evaluate 48 ticks per quarter for exact 32nds, dotted 16ths/32nds, and triplets. Zoom into beats and flag hidden subdivisions. Test rhythm-mode `w/W` vs. `z/Z` without breaking pitch direction or `Ctrl+W`.
- **Meter:** Start with song-wide numerator, denominator, and beat grouping (3/4 vs. 6/8). Then support mid-song meter and key changes. Evaluate pattern-owned meter vs. playback-bar overrides; define how reused patterns fit shorter bars without silently truncating notes.
- **Tempo map:** Anchor changes to `ORDER` occurrences so repeats can differ. Define insertion/deletion behavior and verify seeking, loops, MCP, and exports. Start at bar boundaries; defer ramps and within-bar changes. Keep live game tempo controls separate.
- **Tempo:** Store the beat unit alongside BPM. For example, in 6/8, dotted-quarter = 60 and eighth = 180 describe the same playback speed. Changing tempo should recompute playback timing without changing score positions or note values.
- **Key and scale degrees:** Distinguish changing the key or scale from transposing notes or preserving their entered scale degrees. A degree `3` entered in C major is stored as MIDI E today. If the scale changes to C minor, decide separately whether an explicit degree-preserving edit should turn that note into E-flat and what metadata it would require. A metadata change alone should not silently rewrite pitches.
- **Compatibility:** Existing songs should keep their current 4/4 and quarter-note BPM interpretation, with no timing or pitch changes when opened under a future schema.

## MCP editing

- Add Windows local transport with the same user isolation as macOS and Linux.
- Support chord changes within a bar and explicit passing-tone preferences.

### Collaborative composition proposals

- Offer a session-only connection and consider `chip-1 --mcp` as shorthand for `studio`. Extend relative pitch input with compact pitch/rhythm strings, explicit key changes, and phrase transforms. Let the engine resolve timing and pitches. Support edits from the selected note and protect parts the user wants unchanged.
- Compare batch composition, continuation with ghost notes (accept, dismiss, alternate, audition), and local note-by-note playback of a staged phrase. Avoid one MCP request per note. For whole songs, validate across batches and aim for one review, approval, and undo.

### Current tool contracts

See the [README](./README.md#mcp-editing-macos-and-linux) for setup and relative pitch entry, and the [tool schemas](./src/mcp/tools.ts) for exact inputs.

- **Read:** `get_song_context` and `get_notes` return revision-scoped references. Bars are 1-based positions in playback order, not pattern numbers.
- **Stage:** `preview_edit` batches note, triplet, arrangement, tempo, and chip changes. A repeated pattern is copied for the targeted occurrence unless `repeat` is `all_repeats`. Note references target the base revision.
- **Accompany:** `analyze_harmony` suggests chords. `propose_accompaniment` stages harmony or bass from inferred or supplied chords without changing the lead or drums.
- **Review:** Inspect changes with `get_preview_details` and audition with `play_preview`. `commit_edit` requires proposed playback and user approval. Stale or rejected previews leave the song unchanged. One `undo_edit` reverses an accepted batch. Saving remains explicit.

## Demos and playback SDK

- **Two integration tests:** Use the *Rainbow Tylenol* transcription workflow to test rhythm reuse, accidentals, octave correction, and 32nds. Separately, record a short split-screen demo: one prompt → original four-channel looping theme → audition and approve → solo tracks → move one note by hand → rewrite only the bass. Verify the human edit survives. Label sped-up waits; try a three-voice fugue next.
- **Editable output:** Demonstrate the difference from generated audio with a readable score diff, local playback, and MIDI/WAV export. Compare with [Walzer][walzer] for embedding: explore a JavaScript SDK for composing, playing, and rendering the same score in browsers and games, then adaptive layers and mixing.
