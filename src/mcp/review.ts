import { TRIPLET_KEYS, TRIPLET_SPANS, tripletsIn } from "../model/triplets.ts";
import { DRUM_LANES, type ChannelId, type Note, type Song, type TripletGroup, type TripletSlot } from "../model/types.ts";
import { midiToName } from "../model/theory.ts";
import { tracks } from "./scoreAddress.ts";

export interface OrderEntry { bar: number; patternSlot: number; patternId: string }
export interface NoteChange { before: Note | null; after: Note | null }
export interface TripletChange {
  kind: "triplet";
  before: TripletGroup | null;
  after: TripletGroup | null;
  slots: { slot: number; before: TripletSlot | null; after: TripletSlot | null }[];
}
export interface BarChange {
  bar: number;
  before: OrderEntry | null;
  after: OrderEntry | null;
  beforeOccurrences: readonly number[];
  afterOccurrences: readonly number[];
  lanes: readonly { track: (typeof tracks)[number]; notes: readonly NoteChange[]; triplets: readonly TripletChange[] }[];
  noteCount: number;
  tripletCount: number;
}
export interface EditReview {
  kind: "commit" | "undo";
  scope: string;
  lines: string[];
  warnings: string[];
  order?: { before: OrderEntry[]; after: OrderEntry[] };
  bars?: BarChange[];
}

export function orderEntries(song: Song): OrderEntry[] {
  return song.order.map((slot, i) => ({ bar: i + 1, patternSlot: slot + 1, patternId: song.patterns[slot].id }));
}

function occurrences(entries: readonly OrderEntry[]): Map<number, number[]> {
  const map = new Map<number, number[]>();
  for (const entry of entries) {
    const bars = map.get(entry.patternSlot);
    if (bars) bars.push(entry.bar);
    else map.set(entry.patternSlot, [entry.bar]);
  }
  return map;
}

function equal(a: Note, b: Note): boolean {
  return a.step === b.step && a.pitch === b.pitch && a.length === b.length && a.velocity === b.velocity;
}

function noteChanges(before: readonly Note[], after: readonly Note[], channel: ChannelId): NoteChange[] {
  if (before.length === after.length && before.every((note, i) => equal(note, after[i]))) return [];
  // Pair at the same onset. Melodic gate order matters; only drums match equal hits out of order.
  const bins = new Map<number, { before: Note[]; after: Note[] }>();
  for (const [side, notes] of [["before", before], ["after", after]] as const) {
    for (const note of notes) {
      const key = note.step * DRUM_LANES.length + (channel === 3 ? note.pitch : 0);
      const bin = bins.get(key) ?? { before: [], after: [] };
      bin[side].push(note);
      bins.set(key, bin);
    }
  }
  const result: NoteChange[] = [];
  for (const [, bin] of [...bins].sort(([a], [b]) => a - b)) {
    if (channel !== 3) {
      for (let i = 0; i < Math.max(bin.before.length, bin.after.length); i++) {
        const old = bin.before[i] ?? null;
        const next = bin.after[i] ?? null;
        if (!old || !next || !equal(old, next)) result.push({ before: old, after: next });
      }
      continue;
    }
    const removed: Note[] = [];
    for (const n of bin.before) {
      const i = bin.after.findIndex(other => equal(n, other));
      if (i < 0) removed.push(n);
      else bin.after.splice(i, 1);
    }
    for (let i = 0; i < Math.max(removed.length, bin.after.length); i++) {
      result.push({ before: removed[i] ?? null, after: bin.after[i] ?? null });
    }
  }
  return result;
}

function tripletChanges(before: readonly TripletGroup[], after: readonly TripletGroup[]): TripletChange[] {
  const steps = [...new Set([...before, ...after].map(group => group.step))].sort((a, b) => a - b);
  return steps.flatMap(step => {
    const old = before.find(group => group.step === step) ?? null;
    const next = after.find(group => group.step === step) ?? null;
    const slots = [0, 1, 2].flatMap(index => {
      const from = old?.slots[index] ?? null;
      const to = next?.slots[index] ?? null;
      const key = (slot: TripletSlot | null) => slot?.type === "note" ? `${slot.pitch}:${slot.velocity}:${!!slot.tie}` : slot?.type;
      return key(from) === key(to) ? [] : [{ slot: index + 1, before: from, after: to }];
    });
    return slots.length || old?.spanSteps !== next?.spanSteps ? [{ kind: "triplet", before: old, after: next, slots }] : [];
  });
}

export function buildReview(before: Song, after: Song, scope: string, warnings: string[]): EditReview {
  const oldOrder = orderEntries(before);
  const newOrder = orderEntries(after);
  const oldOccurrences = occurrences(oldOrder);
  const newOccurrences = occurrences(newOrder);
  const byPatternPair = new Map<string, BarChange["lanes"]>();
  const bars: BarChange[] = [];
  let orderChanged = false;
  for (let index = 0; index < Math.max(oldOrder.length, newOrder.length); index++) {
    const old = oldOrder[index] ?? null;
    const next = newOrder[index] ?? null;
    const changed = old?.patternSlot !== next?.patternSlot;
    orderChanged ||= changed;
    const cacheKey = `${old?.patternSlot ?? 0}:${next?.patternSlot ?? 0}`;
    let lanes = byPatternPair.get(cacheKey);
    if (!lanes) {
      const beforePattern = old ? before.patterns[old.patternSlot - 1] : undefined;
      const afterPattern = next ? after.patterns[next.patternSlot - 1] : undefined;
      lanes = ([0, 1, 2, 3] as const)
        .map((ch) => ({
          track: tracks[ch],
          notes: noteChanges(beforePattern?.notes[ch] ?? [], afterPattern?.notes[ch] ?? [], ch),
          triplets: tripletChanges(tripletsIn(beforePattern, ch), tripletsIn(afterPattern, ch)),
        }))
        .filter((lane) => lane.notes.length > 0 || lane.triplets.length > 0);
      byPatternPair.set(cacheKey, lanes);
    }
    if (changed || lanes.length) {
      bars.push({ bar: index + 1, before: old, after: next,
        beforeOccurrences: old ? oldOccurrences.get(old.patternSlot)! : [],
        afterOccurrences: next ? newOccurrences.get(next.patternSlot)! : [],
        lanes, noteCount: lanes.reduce((count, lane) => count + lane.notes.length, 0),
        tripletCount: lanes.reduce((count, lane) => count + lane.triplets.length, 0) });
    }
  }
  const lines: string[] = [];
  if (before.bpm !== after.bpm) lines.push(`BPM: ${before.bpm} → ${after.bpm}`);
  if (before.chip !== after.chip) lines.push(`CHIP: ${before.chip} → ${after.chip}`);
  return { kind: "commit", scope, lines, warnings, bars, order: orderChanged ? { before: oldOrder, after: newOrder } : undefined };
}

export function previewPage(review: EditReview, barFilter: number | undefined, offset: number, limit: number) {
  const bars = (review.bars ?? []).filter(bar => barFilter === undefined || bar.bar === barFilter);
  const affectedBars = bars.map(({ lanes: _lanes, ...bar }) => bar);
  const total = affectedBars.reduce((sum, bar) => sum + bar.noteCount + bar.tripletCount, 0);
  const changes: ((NoteChange | TripletChange) & { bar: number; track: (typeof tracks)[number] })[] = [];
  let skip = offset;
  for (const bar of bars) {
    for (const lane of bar.lanes) {
      for (const items of [lane.notes, lane.triplets] as const) {
        if (skip >= items.length) { skip -= items.length; continue; }
        for (const change of items.slice(skip, skip + limit - changes.length)) {
          changes.push({ ...change, bar: bar.bar, track: lane.track });
        }
        skip = 0;
        if (changes.length === limit) break;
      }
      if (changes.length === limit) break;
    }
    if (changes.length === limit) break;
  }
  return { affectedBars, total, changes, nextOffset: offset + changes.length < total ? offset + changes.length : null };
}

export function labelTriplet(group: TripletGroup | null): string {
  if (!group) return "—";
  const key = TRIPLET_KEYS[TRIPLET_SPANS.findIndex(span => span === group.spanSteps)];
  const pitches = group.slots.map(slot => slot.type === "rest" ? "0" : `${slot.tie ? "&" : ""}${midiToName(slot.pitch)} v${slot.velocity}`);
  return `${key}{${pitches.join(" ")}} @${Math.floor(group.step / 4) + 1}.${group.step % 4}`;
}

export function labelNote(track: (typeof tracks)[number], note: Note | null): string {
  if (!note) return "—";
  const pitch = track === "drums" ? DRUM_LANES[note.pitch]?.code ?? `#${note.pitch}` : midiToName(note.pitch);
  const beat = Math.floor(note.step / 4) + 1;
  return `${pitch} @${beat}.${note.step % 4} ×${note.length} v${note.velocity}`;
}
