# CHIP-1 roadmap

Deferred items and follow-ups are proposals, not release commitments. Implemented work is noted separately.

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

## Hardware MIDI input

- **MIDI piano keyboards:** Select a USB-MIDI input device. Start with live audition on the selected track and step entry at the score cursor. Keep audition separate from recording so playing a keyboard does not change the score until recording is armed.
- **Novation Launchpad and similar MIDI pad grids:** Map pads to drum lanes and pattern steps for finger drumming and step sequencing. Verify mappings on specific Launchpad models before claiming support; consider pad LED feedback after basic input works.
- **Follow-ups:** Add quantized real-time recording, configurable pad mappings, and velocity handling where the selected sound engine supports it. Keep recorded notes in the existing song format and respect the melodic tracks’ monophonic limits.

### MIDI backends to evaluate

- **Node TUI (no GUI):** Plain Node.js does not expose OS MIDI ports. Evaluate [`@julusian/midi`](https://github.com/julusian/node-midi) (native RtMidi bindings, with prebuilt binaries on common platforms) and [`JZZ`](https://github.com/jazz-soft/JZZ) (a shared JavaScript API for browsers and Node; its Node hardware backend uses `jazz-midi`). Verify device discovery, hot-plug behavior, and packaging on the supported Node/OS targets. The terminal editor should not need to launch a browser or Electron to receive MIDI.
- **Browser / Electron:** Evaluate [Web MIDI (`navigator.requestMIDIAccess()`)](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess) in the trusted renderer. No separate MIDI window is needed, but the API requires a supported browser environment, a secure context, and user permission. CHIP-1 currently denies renderer permission requests; grant only the needed MIDI permission to the trusted app origin, without SysEx by default. Do not assume headless browser access works on every target.
- **Vercel TUI `scriptc`:** Compatibility with these Node native add-ons is unverified. Keep the MIDI adapter separate from the editor and test it in a native build before promising support; consider a small MIDI helper process if direct loading does not work.

## Vercel TUI upgrade and UI simplification

**Status: implementation complete for the original scope.** This covers the `0.4.1` upgrade, Swing slider, ghost-note switch, channel tabs, Open Song tree, and shared shortcut keymap. Two runtime verification checks are still open.

### Implemented

- Upgraded `tui` from `0.2.1` to [`0.4.1`][tui-041] in the manifest and lockfile. Replaced hand-drawn buttons and click regions in the toolbar, mixer, arranger, and score ribbon with TUI `Button`. Mixer mute, solo, and ghost-note controls and the toolbar scale lock now use TUI `Switch`. The [shared adapters](./src/ui/controls.ts) preserve CHIP-1's labels and colors without taking keyboard focus away from the score editor.
- Kept custom handling for piano-roll hit mapping, note dragging, score-token selection, right-click actions on durations and arranger slots, and the piano roll's pitch scrollbar. The MCP review dialog handles Ctrl+C as a decline without quitting the editor.
- Replaced the Swing cycle button with a `Slider` that snaps to 0%, 4%, 8%, 14%, or 20% on pointer input. Loading or drawing a song preserves its saved swing, even between or beyond these stops. The mixer channel headers are now vertical `Tabs`, with all four meters kept visible. `Tab`/`Shift+Tab`, `F1`–`F4`, and score-editor arrows keep their existing roles.
- The Open Song `Tree` groups built-in presets and saved songs. Moving the highlight or folding a group doesn't load a song; selecting a leaf uses the existing unsaved-changes prompt. Common Ctrl bindings now use `createKeymap` and supply their labels to the localized Help dialog. Pitch, Rhythm, Repitch, and Grid input still have their own rules.

### Verification

- [x] Automated tests (138 passed), TypeScript checks, CLI and desktop renderer builds, and npm packaging dry run.
- [x] Node CLI smoke test in a PTY: raw keyboard and mouse input, terminal resize, channel selection, Swing, and quitting without saving.
- [ ] Smoke-test input, mouse capture, and resize in the Electron/xterm GUI. The renderer build passed, but the GUI itself was not tested.
- [ ] Verify terminal suspend/resume and input capture after resume where job control is supported.

### Optional follow-ups (outside the completed scope)

- Evaluate a BPM slider without changing tempo shortcuts. An editable volume control remains a separate feature; the mixer percentage is read-only.
- Consider `drawHelp` for one-line hints and adaptive `split`/`align` for dialogs. Keep the full Help dialog, confirmation defaults, and the score editor's drag and right-click interactions.
- Keep `scriptc` compatibility a separate evaluation. Use the [TUI component reference][tui-components] and [`createTestApp`][tui-testing] for future changes.

Keep `tui/agent` optional and limited to UI inspection or smoke tests. The [CHIP-1 MCP song tools](#mcp-editing) still own revision checks, previews, approval, and Undo.

[tui-041]: https://github.com/vercel-labs/tui/releases/tag/v0.4.1
[tui-components]: https://tui-sdk.dev/docs/reference/components
[tui-testing]: https://tui-sdk.dev/docs/guides/testing

## MCP editing

The running editor owns the song, including unsaved changes and undo history. On macOS and Linux, an opt-in local stdio MCP bridge connects to the explicitly named TUI or desktop session. The song tools do not simulate key presses. See [README](./README.md#mcp-editing-macos-and-linux) for setup.

### Read, preview, and apply

| Tool | Behavior |
| --- | --- |
| `get_song_context` | Return song and revision IDs, key, tempo, chip, tracks, playback order, the cursor, and the selected score note. Request `{"include":["engines"]}` for chip metadata and playable MIDI ranges by track. |
| `get_notes` | Read a bounded range of notes, including revision-scoped note references and their score positions. |
| `preview_edit` | Stage a batch of arrangement, note, tempo or chip edits. Return a preview ID, affected bars, ORDER before/after when changed, and warnings without changing the song. |
| `get_preview_details` | Read exact per-note before/after changes, including affected repeat occurrences and ORDER. Use `offset` and `limit` (1–128), follow `nextOffset`, and optionally filter by `bar`. |
| `play_preview` | Audition the original or proposed version of this exact preview in the editor. Appended bars are silent in the original apart from any preceding sound that carries over. |
| `commit_edit` | Require the proposed version of this preview to have started playing, then ask for approval in the editor. Reject a stale preview; make the entire edit one Undo step and do not auto-save. |
| `undo_edit` | Revert the expected last edit; report a conflict rather than undoing a newer user edit. |

### Arrange playback bars

- In `preview_edit.operations`, `{"type":"append_empty_bars","count":3}` turns Blank Canvas’s one scheduled bar into four. It uses unused empty pattern slots before creating new ones and never overwrites notes.
- `{"type":"repeat_bar","bar":2,"count":2}` appends two references to the pattern at playback bar 2. These are repeats, not independent copies. ORDER and pattern slots each have a limit of 128.
- Later operations can use the appended bars with `replace_notes` or `transpose_notes`. By contrast, `edit_note` resolves positions and note references against the base revision, not against notes newly added by the batch.

### Batch note edits: `preview_edit`

Example request: “In bar 4, change the lead note on beat 2 to G5 and make it an eighth note.” Use one `edit_note` operation or batch several in one preview:

```json
{
  "songId": "cadf5850-169d-4a7e-8992-0f73098743f3",
  "revision": 17,
  "operations": [
    {
      "type": "edit_note",
      "position": { "bar": 4, "beat": 2, "substep": 0, "track": "lead" },
      "set": { "pitchMidi": 79, "lengthSteps": 2 }
    }
  ]
}
```

- `bar` is 1-based in playback order, not a pattern number. A quarter-note beat is 1-based within a bar; `substep` is 0–3 within that beat. The example targets the note **starting** there. Alternatively, use a `noteRef` returned by `get_notes` or `get_song_context` at the same revision. Get the actual `songId` and `revision` from `get_song_context`. For a repeated selection, choose from `selectedNote.candidates` explicitly. A selection on a pattern outside ORDER has no editable playback reference.
- Set either field independently. Keep the onset, velocity, and other notes unchanged by default. If only a held note crosses the requested position, return its onset; do not guess that it is the target. Report collisions rather than silently shifting or shortening neighboring notes.
- A reused pattern is copied for just the targeted occurrence by default. Use `"repeat":"all_repeats"` to edit the shared pattern explicitly. Earlier operations cannot redirect a note reference to a different note; if a lane replacement removes the target, the batch is rejected.
- Inspect the full change list through `get_preview_details` or expand each changed bar in the approval dialog. Both read the same staged preview used for A/B audition and commit.

### Add a musical part: `analyze_harmony` and `propose_accompaniment`

Example request: “Add bass to bars 5–8. Make it sound like a tense 16-bit boss theme, leave space for the lead, and resolve at the end.”

1. `analyze_harmony` uses the key, lead, and bass in that range. It returns ranked chord candidates with harmonic function and uncertainty.
2. The calling agent interprets the natural-language style prompt and passes an optional `chords` plan (one chord per bar) plus typed preferences to `propose_accompaniment`. An explicit plan takes precedence over inference. The preferences include `part` (`harmony`, `bass`, or `both`), bar range, register, density, groove, and cadence. For example, it can request a restrained pedal bass and a final dominant-to-tonic cadence. No model call or credential is required inside CHIP-1 for the initial design.
3. The tool returns a staged preview with the chord plan, proposed notes, warnings, and affected tracks. Harmony is a monophonic counterline or arpeggio, not stacked chords; bass favors chord tones on strong beats. Preserve the lead and drums. Fill empty target space by default; replacing an existing part requires explicit scope and approval.

### Vercel TUI integration

[`tui/agent`](https://tui-sdk.dev/docs/guides/agents) exposes a running TUI's visible component state and terminal text through `snapshot`, and drives component actions and keys through `act`. That layer is useful for UI smoke tests and optional UI inspection. It is not a song API: it does not provide note selectors, musical rules, revision checks, or atomic editing. Use CHIP-1's own typed MCP tools for song edits and keep generic TUI control separate and opt-in.

### Follow-ups

- Windows local transport with equivalent user isolation.
- Chord changes within a bar and explicit passing-tone preferences.

### Acceptance checks

- Changing a pitch leaves the rhythm intact; changing a length leaves the pitch and start intact. A bar edit on one occurrence of a reused pattern does not alter the others.
- A prompt-guided accompaniment can be auditioned without mutating the song or touching the lead and drums. A rejected or stale preview leaves the song and undo history unchanged.
- An accepted edit redraws the open editor, marks it dirty, and can be reversed with one Undo. No song file is written without an explicit save.
