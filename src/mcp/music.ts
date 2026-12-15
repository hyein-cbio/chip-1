import { foldMidiToChipRange, getChipPitchRange } from "../audio/chipDriver.ts";
import { defaultPitchMode, relativeMidi, type PitchMode } from "../model/notation.ts";
import type { RelativePitch } from "./tools.ts";
import { MAX_NOTE_LENGTH, MAX_NOTES_PER_CHANNEL } from "../model/songSchema.ts";
import { mod, NOTE_NAMES, SCALE_MAP } from "../model/theory.ts";
import {
  patternHasEvents,
  setTriplets,
  spansOverlap,
  TripletError,
  tripletRuns,
  tripletsIn,
  validateTripletOverlaps,
} from "../model/triplets.ts";
import {
  createEmptyPattern,
  MAX_ORDER_LENGTH,
  MAX_PATTERNS,
  STEPS_PER_PATTERN,
  type ChannelId,
  type Note,
  type Pattern,
  type Song,
  type TripletGroup,
} from "../model/types.ts";
import { trackId, tracks } from "./scoreAddress.ts";
import { fail, MAX_PREVIEW_BARS, type EditNoteOperation, type ToolInput } from "./tools.ts";

const STEPS = STEPS_PER_PATTERN;
const pc = (pitch: number) => mod(pitch, 12);
const compare = (a: Note, b: Note) => a.step - b.step || a.pitch - b.pitch;
export interface BarRange { fromBar: number; toBar: number }
export interface Lane { bar: number; channel: ChannelId }

export function checkRange(song: Song, { fromBar, toBar }: BarRange): void {
  if (fromBar < 1 || toBar < fromBar || toBar > song.order.length || toBar - fromBar + 1 > MAX_PREVIEW_BARS) {
    fail("INVALID_RANGE", `Choose up to ${MAX_PREVIEW_BARS} consecutive bars within 1–${song.order.length}.`);
  }
}

export function patternAt(song: Song, bar: number) {
  const pattern = song.patterns[song.order[bar - 1]];
  if (!pattern) fail("INVALID_RANGE", `Bar ${bar} does not exist in playback order.`);
  return pattern;
}

export class ScoreDraft {
  readonly song: Song;
  readonly lanes = new Map<string, Lane>();
  readonly warnings = new Set<string>();
  readonly base: Song;
  // Identity is draft-local and never stored in Song or .chip.json. It survives sorting and copies made for repeated bars.
  private readonly identities = new WeakMap<Note | TripletGroup, string>();
  private readonly repeatedSources = new Map<number, Pattern>();

  constructor(base: Song, trackIdentities = false) {
    this.base = base;
    this.song = structuredClone(base);
    if (trackIdentities) {
      this.song.patterns.forEach((pattern, p) => pattern.notes.forEach((notes, ch) =>
        notes.forEach((note, i) => this.identities.set(note, `${p}:${ch}:${i}`))));
      this.song.patterns.forEach((pattern, p) => pattern.triplets?.forEach((groups, ch) =>
        groups.forEach((group, i) => this.identities.set(group, `${p}:${ch}:${i}`))));
    }
  }

  copyNote(note: Note, update: Partial<Note> = {}): Note {
    const copy = { ...note, ...update };
    const id = this.identities.get(note);
    if (id !== undefined) this.identities.set(copy, id);
    return copy;
  }

  baseNoteIndex(bar: number, channel: ChannelId, index: number): number {
    const key = `${this.base.order[bar - 1]}:${channel}:${index}`;
    const found = patternAt(this.song, bar).notes[channel].findIndex(note => this.identities.get(note) === key);
    if (found < 0) fail("NOTE_REMOVED_IN_BATCH", "An earlier operation replaced this note. No other note was selected.");
    return found;
  }

  copyGroup(group: TripletGroup): TripletGroup {
    const copy = structuredClone(group);
    const id = this.identities.get(group);
    if (id !== undefined) this.identities.set(copy, id);
    return copy;
  }

  baseGroup(bar: number, channel: ChannelId, index: number): TripletGroup {
    if (!tripletsIn(patternAt(this.base, bar), channel)[index])
      fail("TRIPLET_NOT_FOUND", "The groupRef does not select a triplet in this revision.");
    const key = `${this.base.order[bar - 1]}:${channel}:${index}`;
    const found = tripletsIn(patternAt(this.song, bar), channel).find(group => this.identities.get(group) === key);
    if (!found) fail("TRIPLET_REMOVED_IN_BATCH", "An earlier operation removed or replaced this triplet.");
    return found;
  }

  private nextPatternId(): string {
    let suffix = this.song.patterns.length + 1;
    const used = new Set(this.song.patterns.map(({ id }) => id));
    while (used.has(`P${suffix}`)) suffix++;
    return `P${suffix}`;
  }

  private checkAppend(count: number): void {
    if (this.song.order.length + count > MAX_ORDER_LENGTH) fail("ORDER_LIMIT", `Playback ORDER is limited to ${MAX_ORDER_LENGTH} bars.`);
  }

  appendEmptyBars(count: number): void {
    this.checkAppend(count);
    const assigned = new Set(this.song.order);
    for (let i = 0; i < count; i++) {
      let slot = this.song.patterns.findIndex((p, index) => !assigned.has(index) && !patternHasEvents(p));
      if (slot < 0) {
        if (this.song.patterns.length >= MAX_PATTERNS) fail("PATTERN_LIMIT", "No unused blank pattern slot remains.");
        const fresh = createEmptyPattern(this.song.patterns.length);
        fresh.id = this.nextPatternId();
        slot = this.song.patterns.push(fresh) - 1;
      }
      assigned.add(slot);
      this.song.order.push(slot);
    }
  }

  repeatBar(bar: number, count: number): void {
    this.checkAppend(count);
    const source = structuredClone(patternAt(this.song, bar));
    const slot = this.song.order[bar - 1];
    for (let i = 0; i < count; i++) {
      const appended = this.song.order.push(slot);
      this.repeatedSources.set(appended, source);
      for (const channel of [0, 1, 2, 3] as const) this.lanes.set(`${appended}:${channel}`, { bar: appended, channel });
    }
  }

  write(bar: number, channel: ChannelId, notes: Note[], repeat: "occurrence" | "all_repeats" = "occurrence"): void {
    const pattern = patternAt(this.song, bar);
    const sorted = notes.map(note => this.copyNote(note)).sort(compare);
    const current = pattern.notes[channel];
    if (current.length === sorted.length && [...current].sort(compare).every((note, i) => noteKey(note) === noteKey(sorted[i]))) return;
    this.editablePattern(bar, channel, repeat).notes[channel] = sorted;
  }

  writeGroups(bar: number, channel: 0 | 1 | 2, groups: TripletGroup[], repeat: "occurrence" | "all_repeats"): void {
    const current = tripletsIn(patternAt(this.song, bar), channel);
    if (current.length === groups.length && current.every((group, i) => group === groups[i])) return;
    setTriplets(this.editablePattern(bar, channel, repeat), channel, groups.map(group => this.copyGroup(group)));
  }

  private editablePattern(bar: number, channel: ChannelId, repeat: "occurrence" | "all_repeats"): Pattern {
    const pattern = patternAt(this.song, bar);
    const idx = this.song.order[bar - 1];
    const occurrences = this.song.order.flatMap((p, i) => p === idx ? [i + 1] : []);
    if (repeat === "occurrence" && occurrences.length > 1) {
      let slot = this.song.patterns.length;
      if (slot >= MAX_PATTERNS) {
        const assigned = new Set(this.song.order);
        slot = this.song.patterns.findIndex((candidate, i) => !assigned.has(i) && !patternHasEvents(candidate));
        if (slot < 0) fail("PATTERN_LIMIT", "No pattern slot remains to isolate this occurrence.");
      }
      const unused = this.song.patterns[slot];
      const copy = { ...pattern, id: unused?.id ?? this.nextPatternId(), name: unused?.name ?? pattern.name,
        notes: pattern.notes.map(lane => lane.map(note => this.copyNote(note))) as typeof pattern.notes };
      if (pattern.triplets)
        copy.triplets = pattern.triplets.map((lane) => lane.map((group) => this.copyGroup(group))) as NonNullable<Pattern["triplets"]>;
      this.song.patterns[slot] = copy;
      this.song.order[bar - 1] = slot;
      this.warnings.add(`Bar ${bar} uses a copy of its shared pattern.`);
      this.lanes.set(`${bar}:${channel}`, { bar, channel });
      return copy;
    }
    for (const at of occurrences) this.lanes.set(`${at}:${channel}`, { bar: at, channel });
    if (occurrences.length > 1) this.warnings.add(`Shared pattern edit affects bars ${occurrences.join(", ")}.`);
    return pattern;
  }

  validate(): void {
    if (JSON.stringify(this.song) === JSON.stringify(this.base)) fail("NO_CHANGE", "The proposal makes no changes.");
    try { validateTripletOverlaps(this.song); }
    catch (err) {
      if (!(err instanceof TripletError)) throw err;
      fail("TRIPLET_COLLISION", err.message);
    }
    // Check changed lanes in playback order, including notes held across either barline.
    for (const { bar, channel } of this.lanes.values()) {
      const notes = patternAt(this.song, bar).notes[channel];
      if (notes.length > MAX_NOTES_PER_CHANNEL) {
        fail("NOTE_LIMIT", `Bar ${bar}, ${tracks[channel]} exceeds the ${MAX_NOTES_PER_CHANNEL}-note lane limit.`);
      }
      const repeatedSource = this.repeatedSources.get(bar);
      const basePattern = this.base.patterns[this.base.order[bar - 1]] ?? repeatedSource;
      const previous = new Map<string, number>();
      for (const note of basePattern?.notes[channel] ?? []) {
        const key = noteKey(note);
        previous.set(key, (previous.get(key) ?? 0) + 1);
      }
      const seen = new Map<string, number>();
      for (const note of notes) {
        const key = noteKey(note);
        const occurrences = (seen.get(key) ?? 0) + 1;
        seen.set(key, occurrences);
        if (occurrences > 1 && occurrences > (previous.get(key) ?? 0)) {
          fail("NOTE_COLLISION", `Duplicate note in bar ${bar}, ${tracks[channel]}.`);
        }
        if (previous.has(key)) {
          if (repeatedSource && overlaps(this.song, bar, channel, note, note, undefined, true)) {
            fail("NOTE_COLLISION", `The repeated note overlaps another bar at bar ${bar}, ${tracks[channel]}, step ${note.step}.`);
          }
          continue;
        }
        if (!Number.isInteger(note.step) || note.step < 0 || note.step >= STEPS ||
            !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > (channel === 3 ? 7 : 127) ||
            !Number.isInteger(note.length) || note.length < 1 || note.length > (channel === 3 ? 1 : MAX_NOTE_LENGTH)) {
          fail("INVALID_NOTE", `Invalid step, pitch or length in bar ${bar}, ${tracks[channel]}.`);
        }
        if (overlaps(this.song, bar, channel, note, note)) {
          fail("NOTE_COLLISION", `The edit overlaps another note in bar ${bar}, ${tracks[channel]}, step ${note.step}.`);
        }
        if (channel !== 3 && foldMidiToChipRange(this.song.chip, channel, note.pitch) !== note.pitch) {
          this.warnings.add(`Some ${tracks[channel]} notes will be octave-folded by ${this.song.chip}.`);
        }
      }
    }
    if (this.song.chip !== this.base.chip) {
      const scheduled = new Set(this.song.order);
      for (const ch of [0, 1, 2] as const) {
        const changesOctave = [...scheduled].some(slot => this.song.patterns[slot].notes[ch].some(note =>
          foldMidiToChipRange(this.base.chip, ch, note.pitch) !== foldMidiToChipRange(this.song.chip, ch, note.pitch)));
        if (changesOctave)
          this.warnings.add(
            `Some ${tracks[ch]} notes will be octave-folded differently when switching from ${this.base.chip} to ${this.song.chip}.`,
          );
      }
    }
  }
}

const noteKey = (n: Note) => `${n.step}:${n.pitch}:${n.length}:${n.velocity}`;

function wrappedOrderBar(song: Song, bar: number): number {
  const count = song.order.length;
  return mod(bar - 1, count) + 1;
}

function overlaps(
  song: Song, bar: number, channel: ChannelId, note: Note, self?: Note,
  replacementAt?: (bar: number) => readonly Note[] | undefined,
  otherBarsOnly = false,
): boolean {
  const start = (bar - 1) * STEPS + note.step;
  const end = start + note.length;
  // Loaded note lengths are capped at 64 steps. ORDER loops, so neighbor bars may belong to another pass.
  for (let at = bar - 4; at <= Math.ceil(end / STEPS); at++) {
    if (otherBarsOnly && at === bar) continue;
    const wrapped = wrappedOrderBar(song, at);
    const pattern = patternAt(song, wrapped);
    if (tripletsIn(pattern, channel).some((group) => spansOverlap(start, note.length, (at - 1) * STEPS + group.step, group.spanSteps)))
      return true;
    const notes = replacementAt?.(wrapped) ?? pattern.notes[channel];
    for (const other of notes) {
      const otherStart = (at - 1) * STEPS + other.step;
      if ((at !== bar || other !== self) && (channel !== 3 || note.pitch === other.pitch) &&
          otherStart < end && otherStart + other.length > start) return true;
    }
  }
  return false;
}

export function resolveScorePitch(
  song: Song, channel: ChannelId, pitch: RelativePitch, previous: number | null, mode = defaultPitchMode(channel),
): number {
  const { degree, accidental, relation, octave } = pitch;
  const anchor = octave === undefined ? previous : null;
  const midi = relativeMidi(degree, accidental, anchor, octave ?? 4, relation, song.rootNote, song.scale, mode);
  if (midi === null || midi < 0 || midi > 127) fail("INVALID_INPUT", "Relative pitch outside MIDI range.");
  return midi;
}

export function resolveScoreNotes(
  song: Song, channel: ChannelId, notes: (Omit<Note, "pitch"> & { pitch: number | RelativePitch })[], mode?: PitchMode,
): Note[] {
  let previous: number | null = null;
  return notes.toSorted((a, b) => a.step - b.step).map(note => {
    previous = typeof note.pitch === "number" ? note.pitch : resolveScorePitch(song, channel, note.pitch, previous, mode);
    return { ...note, pitch: previous };
  });
}

export function editOneNote(draft: ScoreDraft, input: EditNoteOperation): number {
  let bar: number, channel: ChannelId, index: number;
  if (input.position) {
    ({ bar } = input.position);
    channel = trackId(input.position.track);
    const step = (input.position.beat - 1) * 4 + input.position.substep;
    const notes = patternAt(draft.base, bar).notes[channel];
    const matches = notes.flatMap((n, i) => n.step === step ? [i] : []);
    if (matches.length > 1) fail("AMBIGUOUS_NOTE", "Multiple notes start there; choose a noteRef from get_notes.");
    if (!matches.length) {
      for (let at = bar; at >= bar - 4; at--) {
        const sourceBar = wrappedOrderBar(draft.base, at);
        const relativeStep = (bar - at) * STEPS + step;
        const held = patternAt(draft.base, sourceBar).notes[channel].find(n => n.step < relativeStep && n.step + n.length > relativeStep);
        if (held)
          fail(
            "HELD_NOTE",
            `The sounding note starts in bar ${sourceBar}, beat ${Math.floor(held.step / 4) + 1}, substep ${held.step % 4}.`,
          );
      }
      fail("NOTE_NOT_FOUND", "No note starts at that position.");
    }
    [index] = matches;
  } else {
    const [b, ch, i] = input.noteRef!.split(":").slice(1).map(Number);
    bar = b;
    channel = ch as ChannelId;
    index = i;
  }
  if (!patternAt(draft.base, bar).notes[channel][index]) fail("NOTE_NOT_FOUND", "The noteRef does not select a note in this revision.");
  const notes = patternAt(draft.song, bar).notes[channel];
  const draftIndex = draft.baseNoteIndex(bar, channel, index);
  const note = notes[draftIndex];
  const pitch = input.set.relative ? resolveScorePitch(draft.song, channel, input.set.relative, note.pitch, input.pitchMode)
    : input.set.pitchMidi ?? note.pitch;
  const revised = draft.copyNote(note, { pitch, length: input.set.lengthSteps ?? note.length });
  draft.write(bar, channel, notes.map((n, i) => i === draftIndex ? revised : n), input.repeat);
  return bar;
}

const intervals = { major: [0, 4, 7], minor: [0, 3, 7], diminished: [0, 3, 6], augmented: [0, 4, 8], dominant7: [0, 4, 7, 10] } as const;
type Quality = keyof typeof intervals;
interface Chord { root: number; quality: Quality }
const suffix: Record<Quality, string> = { major: "", minor: "m", diminished: "dim", augmented: "aug", dominant7: "7" };
const chordName = ({ root, quality }: Chord) => `${NOTE_NAMES[root]}${suffix[quality]}`;
const contains = (chord: Chord, pitch: number) => intervals[chord.quality].some(n => pc(pitch - chord.root) === n);

function harmonyScale(song: Song): readonly number[] {
  const scale = SCALE_MAP[song.scale].intervals;
  return scale.length === 7 ? scale : SCALE_MAP[song.scale === "pentMin" ? "minor" : "major"].intervals;
}

function chordFunction(song: Song, chord: Chord): string {
  const degree = pc(chord.root - song.rootNote);
  return degree === 0 ? "tonic" : degree === 7 || degree === 11 ? "dominant" : degree === 2 || degree === 5 ? "predominant" : "color";
}

function* soundingNotes(pattern: Pattern, channel: 0 | 2) {
  yield* pattern.notes[channel];
  for (const group of tripletsIn(pattern, channel)) for (const run of tripletRuns(group)) {
    yield { step: group.step + run.start * group.spanSteps / 3, length: (run.end - run.start) * group.spanSteps / 3,
      pitch: run.pitch, velocity: run.velocity };
  }
}

function evidence(song: Song, bar: number, channel: 0 | 2): { pitch: number; weight: number }[] {
  const result: { pitch: number; weight: number }[] = [];
  for (let at = bar - 4; at <= bar; at++) {
    for (const n of soundingNotes(patternAt(song, wrappedOrderBar(song, at)), channel)) {
      const start = n.step - (bar - at) * STEPS;
      const count = Math.min(STEPS, start + n.length) - Math.max(0, start);
      if (count > 0) result.push({ pitch: n.pitch, weight: (count + (start === 0 || start === 8 ? 4 : 0)) * (channel === 2 ? 1.5 : 1) });
    }
  }
  return result;
}

export function analyzeHarmony(song: Song, range: BarRange) {
  checkRange(song, range);
  const scale = harmonyScale(song);
  const pool: Chord[] = scale.map((n, i) => {
    const third = pc(scale[(i + 2) % 7] - n);
    const fifth = pc(scale[(i + 4) % 7] - n);
    return {
      root: pc(song.rootNote + n),
      quality: third === 3 ? (fifth === 6 ? "diminished" : "minor") : fifth === 8 ? "augmented" : "major",
    };
  });
  return Array.from({ length: range.toBar - range.fromBar + 1 }, (_, i) => {
    const bar = range.fromBar + i;
    const notes = [...evidence(song, bar, 0), ...evidence(song, bar, 2)];
    const weight = notes.reduce((sum, n) => sum + n.weight, 0);
    const ranked = pool.map(chord => {
      const match = notes.reduce((sum, n) => sum + (contains(chord, n.pitch) ? n.weight : 0), 0);
      return {
        ...chord,
        name: chordName(chord),
        function: chordFunction(song, chord),
        fit: weight ? Number((match / weight).toFixed(3)) : null,
      };
    }).sort((a, b) => (b.fit ?? 0) - (a.fit ?? 0) || Number(b.function === "tonic") - Number(a.function === "tonic"));
    const uncertainty = !notes.length ? "no_evidence" : (ranked[0].fit! - ranked[1].fit! < 0.15 ? "ambiguous" : "lower");
    return { bar, uncertainty, candidates: ranked.slice(0, 3), tonic: pool[0] };
  });
}

function soundingLeadPitch(song: Song, bar: number, step: number): number | undefined {
  for (let at = bar; at >= bar - 4; at--) {
    const relativeStep = step + (bar - at) * STEPS;
    const lead = [...soundingNotes(patternAt(song, wrappedOrderBar(song, at)), 0)].findLast(
      (n) => n.step <= relativeStep && n.step + n.length > relativeStep,
    );
    if (lead) return foldMidiToChipRange(song.chip, 0, lead.pitch);
  }
  return undefined;
}

export function proposeParts(draft: ScoreDraft, input: ToolInput<"propose_accompaniment">) {
  const song = draft.base;
  const analysis = analyzeHarmony(song, input);
  if (input.chords && input.chords.length !== analysis.length) fail("INVALID_CHORD_PLAN", "Give exactly one chord per requested bar.");
  const plan: Chord[] = input.chords ?? analysis.map(row => row.candidates[0]);
  if (input.cadence === "resolve") {
    if (input.chords) {
      draft.warnings.add("The explicit chord plan takes precedence; cadence 'resolve' was not applied.");
    } else {
      plan[plan.length - 1] = analysis[0].tonic;
      if (plan.length > 1) plan[plan.length - 2] = { root: pc(song.rootNote + 7), quality: "dominant7" };
    }
  }
  if (!input.chords && analysis.some((row) => row.uncertainty !== "lower"))
    draft.warnings.add("Some chords are ambiguous; audition or supply explicit chords.");
  const channels: (1 | 2)[] = input.part === "both" ? [1, 2] : [input.part === "bass" ? 2 : 1];
  const offsets = input.groove === "syncopated"
    ? { sparse: [0, 10], medium: [0, 6, 10, 14], busy: [0, 3, 6, 8, 10, 13, 14] }[input.density]
    : { sparse: [0, 8], medium: [0, 4, 8, 12], busy: [0, 2, 4, 6, 8, 10, 12, 14] }[input.density];
  const reg = { low: -7, middle: 0, high: 7 }[input.register];
  let generated = 0;
  for (const channel of channels) {
    const requested = (channel === 2 ? 43 : 60) + reg;
    const [min, max] = getChipPitchRange(song.chip, channel);
    const center = Math.min(max - 6, Math.max(min + 6, requested));
    if (center !== requested) draft.warnings.add(`${tracks[channel]} register was adjusted to fit ${song.chip}.`);
    let previous = center;
    const replacing = input.mode === "replace";
    const replacements = new Map<number, Note[]>();
    // Ignore old notes throughout the requested scope, but check the new notes already proposed there.
    const replacementAt = replacing ? (bar: number) =>
      bar >= input.fromBar && bar <= input.toBar ? replacements.get(bar) ?? [] : undefined : undefined;
    for (let i = 0; i < analysis.length; i++) {
      const bar = analysis[i].bar;
      const chord = plan[i];
      const notes: Note[] = replacing ? [] : [...patternAt(draft.song, bar).notes[channel]];
      if (replacing) replacements.set(bar, notes);
      for (const [j, step] of offsets.entries()) {
        const strong = step % 8 === 0;
        const tone = channel === 2 && (strong || input.groove === "pedal") ? chord.root
          : channel === 1 && (input.groove === "arpeggio" || input.groove === "pedal")
            ? pc(chord.root + intervals[chord.quality][j % intervals[chord.quality].length]) : null;
        const lead = soundingLeadPitch(song, bar, step);
        const pitches = Array.from({ length: 17 }, (_, k) => center - 8 + k).filter(p =>
          (tone === null ? contains(chord, p) : pc(p) === tone) && foldMidiToChipRange(song.chip, channel, p) === p);
        const cost = (p: number) => Math.abs(previous - p) + Math.abs(center - p) * 0.25 +
          (lead === undefined ? 0 : (p >= lead ? 8 : 0) + ([0, 1, 11].includes(pc(lead - p)) ? 5 : 0));
        pitches.sort((a, b) => cost(a) - cost(b));
        const pitch = pitches[0];
        if (pitch === undefined) continue;
        const length = Math.max(1, (offsets[j + 1] ?? STEPS) - step - (input.groove === "syncopated" ? 1 : 0));
        const note: Note = { pitch, step, length, velocity: strong ? 0.82 : 0.65 };
        if (overlaps(draft.song, bar, channel, note, undefined, replacementAt)) continue;
        notes.push(note);
        generated++;
        previous = pitch;
      }
      if (replacing && !notes.length) {
        replacements.set(bar, patternAt(draft.song, bar).notes[channel]);
        draft.warnings.add(`No ${tracks[channel]} accompaniment fits in bar ${bar}; the existing part was kept.`);
        continue;
      }
      draft.write(bar, channel, notes);
    }
  }
  if (input.mode === "replace" && generated === 0)
    fail("NO_ACCOMPANIMENT", "No replacement accompaniment fits without overlapping notes outside the selected bars.");
  return plan.map((chord, i) => ({
    bar: analysis[i].bar,
    root: chord.root,
    quality: chord.quality,
    name: chordName(chord),
    function: chordFunction(song, chord),
  }));
}
