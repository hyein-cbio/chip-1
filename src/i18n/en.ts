import { CHIP_ENGINES } from "../model/types.ts";

export const en = {
  desktop: {
    stopped: "The CHIP-1 editor stopped unexpectedly. See the application logs for details.",
  },
  cli: {
    help: `CHIP-1 — Handwritten Score Chiptune TUI DAW (vercel-labs/tui + tetorica-fm2612 WASM)

Usage:
  chip-1 [song.chip.json] [options]

Options:
  --lang <en|ko>         Interface language (default: en)
  --preset <id>          Start with preset: overworld | lullaby | neon | boss | c64 | blank
  --chip <id>            Override sound engine (see IDs below)
  --export-wav <path>    Render song through its real sound chip to .wav and exit
  --export-score <path>  Export interactive VexFlow Web Score (.html) and exit
  --theme <paper|neon>   Default theme for --export-score (default: paper)
  --no-audio             Omit embedded chip WAV audio in --export-score
  --headless             Run without system audio output (visual-only)
  --mcp-session <name>   Enable local editing tools for this named session (macOS/Linux)
  mcp --session <name>   Run the MCP stdio bridge for an open editor session
  -h, --help             Show this help message

Sound engine IDs: ${CHIP_ENGINES.map(({ id }) => id).join(", ")}`,
    invalidLanguage: "--lang requires either en or ko.",
    invalidMcpSession: "An MCP session name needs 1–32 letters, digits, underscores or hyphens.",
    mcpBridgeUsage: "Usage: chip-1 mcp --session <name>",
  },
  mcp: {
    title: "MCP edit review",
    review: (scope: string) => "Review proposed edit · " + scope,
    undoPrompt: "Undo the most recent MCP edit?",
    cancel: "Decline",
    apply: "Apply without saving",
    undo: "Undo without saving",
    hint: "Tab: choices / bars / details · Enter select · Esc decline",
    orderBefore: "ORDER before",
    orderAfter: "ORDER after",
    bar: (bar: number) => "Bar " + bar,
    barSummary: (bar: number, count: number) => "Bar " + bar + " · " + count + (count === 1 ? " note change" : " note changes"),
    patternUses: (before: string, after: string) => "Pattern used in bars: " + before + " → " + after,
    applied: "MCP edit applied · Ctrl+Z to undo",
    auditioning: "Playing MCP preview · Space starts normal playback",
  },
  chipPicker: {
    title: "HARDWARE SOUND CHIP / DSP",
    heading: "Switch the sound engine without changing the score.",
    hint: "↑/↓ Navigate · Enter Select · Esc Cancel",
    failed: (chip: string, detail: string) => `Chip init failed (${detail}); still using ${chip}.`,
  },
  language: {
    title: "Language",
    hint: "Click or Enter to select · Esc Cancel",
    changed: "Language changed for this session.",
  },
  footer: {
    pen: "Space Play · 1–7 Notes / 0 Rest · B Rhythm · Ctrl+C Quit",
    repitch: "1–7 Replace Pitch · ←→ Select · Ctrl+U / Esc Exit",
    rhythm: "Space Play · qasdf Durations · ←→ Move · B Pitch · Ctrl+C Quit",
    grid: "Space Play · Enter Note · V Pitch · B Rhythm · Ctrl+C Quit",
  },
  ribbon: {
    modes: { pen: "✎ Pitch", rhythm: "♫ Rhythm", repitch: "↻ Pitch Only", grid: "⊞ GRID" },
    relation: { auto: "· Auto", up: "↗ Up", down: "↘ Down", same: "= Same" },
    hints: {
      pen: "1–7 Notes / 0 Rest · ↑↓= Direction · B Rhythm · T Tie",
      repitch: "1–7 Replace Pitch · ←→ Select · ↑↓= Direction · Ctrl+U / Esc Exit",
      rhythm: "←→ Move · 0 Insert Rest · Home First · Bksp Previous · B Pitch",
      grid: "Arrows + Enter · V Pitch · B Rhythm",
    },
    drumPen: "Drums: 1–7 or K S C T H O L X · Shift Stack · 0 Rest · Bksp Erase",
    drumGrid: "Grid: Arrows + Enter/Click · W Kit · Ctrl+R Groove · V Drum Pen",
    dotted: "⇧/⌥:Dot",
    repitchButton: "Pitch Only",
  },
  unsaved: {
    title: "Unsaved changes",
    heading: (title: string) => `Unsaved changes in “${title}”.`,
    quit: { save: "Save and quit", discard: "Quit without saving" },
    open: { save: "Save and open", discard: "Open without saving" },
    cancel: "Cancel",
    hint: "Enter Confirm · Esc Cancel",
    recoveryHint: "Ctrl+C Force quit (write recovery copy)",
  },
  resetPattern: {
    title: (pattern: string) => `Reset ${pattern}?`,
    heading: "Clear all four channels? The pattern and ORDER stay.",
    cancel: "Cancel",
    confirm: "Clear all notes",
    hint: "Enter Select · Esc Cancel",
  },
  patternActions: {
    title: (pattern: string) => `${pattern} options`,
    heading: "Reset clears the notes but keeps the slot. Delete removes the slot.",
    lastPattern: "At least one pattern must remain. You can still clear its notes.",
  },
  deletePattern: {
    title: (pattern: string) => `Delete ${pattern}?`,
    heading: "Remove this slot and its ORDER entries. Later patterns move up. Ctrl+Z to undo.",
    action: "Delete pattern…",
    confirm: "Delete slot and renumber",
  },
  mixer: {
    swing: "SWING",
    swingChanged: (percent: number) => `Swing → ${percent}%`,
  },
  songPicker: {
    title: "Open Song",
    presets: "Built-in presets",
    saved: "Saved songs",
    savedFile: (name: string) => `♪ Saved: ${name}`,
    hint: "↑/↓ Move · ←/→ Fold/Open · Enter Select · Esc Cancel",
    loadError: (reason: string) => `Load error: ${reason}`,
  },
  help: {
    title: "CHIP-1 Score & Chip Shortcuts",
    composing: "Pitch & Rhythm Modes",
    controls: "Chips & DAW Controls",
    pitchRhythm: "Switch between Pitch and Rhythm modes",
    repitch: "Replace pitches in this pattern without changing timing",
    degrees: "Enter scale degrees; advance at the end of a bar",
    accidentals: "Sharps / flats (e.g. ⇧4 for ♯4, ⌥6 for ♭6)",
    durations: "Set duration: 4, 2, 1, ½, or ¼ beats",
    dotted: "Dotted duration (×1.5); . toggles the dot",
    stamp: "In Rhythm mode, set length and advance to next note",
    direction: "Next note: up / down / same",
    reviseDirection: "Change the previous note's direction",
    restTie: "Insert a rest / extend a note to tie it",
    octave: "Lower / raise the starting octave",
    erase: "Erase and rewind; in Rhythm mode, go back one note",
    playback: "Play / pause",
    language: "Change the interface language",
    grid: "Switch between Pitch and piano-roll Grid modes",
    channel: "Select a channel (Lead/Harm/Bass/Drums)",
    chip: "Choose a sound engine",
    patch: "Change patch; Ctrl+D changes pulse duty",
    muteSolo: "Mute / solo a channel",
    transpose: "Transpose the key by one semitone",
    scale: "Choose key and scale / toggle scale lock",
    pattern: "Previous / next pattern; switch playback mode",
    newPattern: "Add a blank pattern",
    resetPattern: "Clear all notes in the selected pattern",
    patternActionsKey: "Right-click pattern",
    patternActions: "Clear notes or delete the pattern slot",
    duplicatePreviousPattern: "Copy the previous pattern into the current blank pattern",
    selectScoreNoteKey: "Click score note",
    selectScoreNote: "Select a note to start editing its rhythm",
    dragKey: "Drag note",
    dragNote: "Move a note in time and pitch within its pattern",
    orderNavigation: "Jump to the previous / next song order slot",
    openEditRiff: "Open a song / edit MML / generate a riff",
    saveExportQuit: "Save JSON / export WAV / quit",
    example: "Try it: 17654321 → B → s A q S a s s d → Space",
    hint: "Esc Close · ↑/↓ Scroll",
  },
  status: {
    tempoChanged: (bpm: number) => `Tempo: ${bpm} BPM`,
    channelMute: (name: string, muted: boolean) => `${name} ${muted ? "muted" : "unmuted"}`,
    channelSolo: (name: string, solo: boolean) => `${name} solo ${solo ? "ON" : "OFF"}`,
    playbackPaused: "Paused",
    playbackStarted: (pattern: string | null, bpm: number, chip: string) => `Playing ${pattern ?? "Song"} (${bpm} BPM · ${chip})`,
    playModeChanged: (song: boolean): string => song ? "Song Mode (full arrangement)" : "Pattern Loop Mode",
    patternSelected: (id: string, name: string, fromStart: boolean) => `Pattern ${id}: ${name}${fromStart ? " (step 1 ready)" : ""}`,
    ghostNotesChanged: (shown: boolean): string => shown ? "Ghost notes ON" : "Ghost notes OFF",
    scaleLockChanged: (locked: boolean): string => locked ? "Scale Lock ON" : "Chromatic view",
    pitchReady: "✎ Pitch mode: 1–7 Notes · 0 Rest · B Rhythm",
    repitchReady: (index: number, total: number, pitch: string) =>
      `↻ Pitch Only #${index}/${total} (${pitch}) · 1–7 to replace`,
    repitchChanged: (pitch: string, next: number, total: number) => `↻ ${pitch} · Next #${next}/${total}`,
    repitchDone: (pitch: string) => `↻ ${pitch} · End of pattern · ← to revisit, Esc to exit`,
    repitchAtEnd: "End of pattern. Use ← to revisit a note or Esc to exit.",
    repitchEmpty: (id: string) => `${id} has no notes to repitch on this channel.`,
    repitchDrums: "Pitch Only mode is for melodic channels, not drums.",
    gridReady: "⊞ Grid: Arrows + Enter · 1–4 Select Channel",
    rhythmReady: (index: number, total: number, item: string) =>
      `♫ Rhythm mode (#${index}/${total} · ${item}): q/a/s/d/f (⇧/⌥ for dots)`,
    rhythmNeedsNotes: "Enter notes in Pitch mode with 1–7, then press B for Rhythm mode.",
    rhythmPatternEmpty: (id: string) => `No notes or rests to edit in ${id} on this channel.`,
    rhythmHint: "♫ Use q/a/s/d/f for durations or press B for Pitch mode.",
    drumsHint: "Drums: use 1–7 or K S C T H O L X; 0 is a rest.",
    penFull: (max: number) => `The last pattern (P${max}) is full. Move the cursor or erase with Backspace.`,
    penAdvance: (pattern: string) => ` → ${pattern} (B: Rhythm)`,
    penEnd: (max: number) => ` · End of P${max} (limit: ${max} patterns)`,
    patternLimit: (max: number) => `Pattern bank is full (${max} patterns)`,
    createdPattern: (id: string) => `Created ${id}`,
    patternAlreadyEmpty: (id: string) => `${id} is already empty`,
    patternReset: (id: string) => `Cleared all notes in ${id} · Ctrl+Z to undo`,
    patternDeleted: (id: string) => `Deleted ${id} and updated ORDER · Ctrl+Z to undo`,
    noPreviousPattern: "P1 has no previous pattern to copy",
    duplicatePatternNeedsBlank: (id: string) => `${id} is not empty. Copy into a blank pattern instead.`,
    duplicatePatternOverflow: (id: string) => `Cannot copy into ${id}: a sustained note would extend past the pattern bank.`,
    duplicatedPattern: (from: string, to: string) => `Copied ${from} into ${to} · Ctrl+Z to undo`,
    scoreNoteSelected: (pitch: string) => `Selected ${pitch} · B to edit its rhythm`,
    noteMoved: (pitch: string, step: number) => `Moved ${pitch} to step ${step}`,
    noteMoveBlocked: "Note not moved: the destination overlaps another note or crosses the pattern edge.",
    orderLimit: (max: number) => `Song order is full (${max} slots)`,
    orderIncomplete: "Edited notes kept, but song order is full. Some patterns are not in the song order.",
    nextRelation: (relation: string) => `Next note → ${relation}`,
    revisedRelation: (relation: string, degree: string, pitch: string) =>
      `✎ Direction (${relation}) → ${degree} (${pitch})`,
    duration: (label: string) => `Duration → ${label}`,
    steps: (symbol: string, count: number) => `${symbol} (${count} ${count === 1 ? "step" : "steps"})`,
    dotted: (symbol: string, count: number) => `Toggle dot → ${symbol} (${count} ${count === 1 ? "step" : "steps"})`,
    beatLength: (symbol: string, beats: string, dotted: boolean) =>
      `${symbol} ${dotted ? "dotted " : ""}${beats} ${beats === "1" ? "beat" : "beats"}`,
    minimumDuration: (length: string) => `Duration → ${length} (minimum: 1 step)`,
    tieNeedsNote: "Enter a note before pressing T to tie it.",
    tieAtEnd: "This note already reaches the end of the bar.",
    tied: (pitch: string, symbol: string, steps: number) => `✎ Tie → ${pitch} (${symbol}, ${steps} steps)`,
    erased: (pitch: string, step: number) => `✎ Erased ${pitch} → step ${step}`,
    transposed: (delta: string, key: string) => `Transposed (${delta} semitones) → ${key}`,
    rest: "Rest (0)",
    rhythmOverflow: (detail: string) => `♫ Not applied: ${detail}`,
    nothingToStamp: "No notes or rests to edit.",
    rhythmDone: (total: number, item: string, duration: string) =>
      `♫ Finished #${total}/${total} (${item} → ${duration}). Press Space to play.`,
    rhythmStamped: (index: number, total: number, item: string, duration: string, next: number, nextItem: string, pattern: string) =>
      `♫ #${index}/${total} ${item} → ${duration} · Next #${next} ${nextItem} (${pattern})`,
    relationReset: "Direction reset. Quit with Ctrl+C or [×].",
    quitHint: "Quit with Ctrl+C, Ctrl+X, or [×].",
    firstRhythmItem: "♫ Moved to first item (#1)",
    lastRhythmItem: (total: number) => `♫ Moved to last item (#${total})`,
    previousRhythmItem: (index: number, total: number, item: string) =>
      `♫ Edit previous item #${index}/${total} (${item})`,
    insertedRhythmRest: (steps: number) => `♫ Inserted rest (0) (+${steps} steps)`,
    drumRest: (step: number) => `✎ Drum rest (0) → step ${step}`,
    penRest: (duration: string, pattern: string, step: number) =>
      `✎ Rest (0) (${duration}) → ${pattern} step ${step}`,
    penOctave: (octave: number, pitch: string) => `✎ Starting octave → Oct ${octave} (1 = ${pitch})`,
    saved: (filename: string) => `Saved ${filename}`,
    saveFailed: (detail: string) => `Save failed: ${detail}`,
    exportInProgress: "An export is already in progress.",
    songListFailed: (detail: string) => `Could not list saved songs: ${detail}`,
    loaded: (title: string) => `Loaded “${title}”. Press Space to play.`,
    audition: (channel: string, pitch: string, adjustment: string) => `Audition ${channel}: ${pitch}${adjustment}`,
    placed: (pitch: string, step: number, adjustment: string) => `Placed ${pitch} @ step ${step}${adjustment}`,
    foldedPitch: (chip: string, pitch: string) => ` (${chip} range → ${pitch})`,
  },
};

export type Messages = typeof en;
