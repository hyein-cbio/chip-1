import { DRUM_LANES, type ChannelId, type Note, type Song } from "../model/types.ts";
import { midiToName } from "../model/theory.ts";
import { tracks } from "./scoreAddress.ts";

export interface OrderEntry { bar: number; patternSlot: number; patternId: string }
export interface NoteChange { before: Note | null; after: Note | null }
export interface BarChange {
  bar: number;
  before: OrderEntry | null;
  after: OrderEntry | null;
  beforeOccurrences: readonly number[];
  afterOccurrences: readonly number[];
  lanes: readonly { track: (typeof tracks)[number]; notes: readonly NoteChange[] }[];
  noteCount: number;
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
      const beforePattern = old ? before.patterns[old.patternSlot - 1] : null;
      const afterPattern = next ? after.patterns[next.patternSlot - 1] : null;
      lanes = ([0, 1, 2, 3] as const).map(ch => ({ track: tracks[ch], notes: noteChanges(beforePattern?.notes[ch] ?? [], afterPattern?.notes[ch] ?? [], ch) }))
        .filter(lane => lane.notes.length > 0);
      byPatternPair.set(cacheKey, lanes);
    }
    if (changed || lanes.length) {
      bars.push({ bar: index + 1, before: old, after: next,
        beforeOccurrences: old ? oldOccurrences.get(old.patternSlot)! : [],
        afterOccurrences: next ? newOccurrences.get(next.patternSlot)! : [],
        lanes, noteCount: lanes.reduce((count, lane) => count + lane.notes.length, 0) });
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
  const total = affectedBars.reduce((sum, bar) => sum + bar.noteCount, 0);
  const changes: (NoteChange & { bar: number; track: (typeof tracks)[number] })[] = [];
  let skip = offset;
  for (const bar of bars) {
    for (const lane of bar.lanes) {
      if (skip >= lane.notes.length) { skip -= lane.notes.length; continue; }
      for (const change of lane.notes.slice(skip, skip + limit - changes.length)) {
        changes.push({ ...change, bar: bar.bar, track: lane.track });
      }
      skip = 0;
      if (changes.length === limit) break;
    }
    if (changes.length === limit) break;
  }
  return { affectedBars, total, changes, nextOffset: offset + changes.length < total ? offset + changes.length : null };
}

export function labelNote(track: (typeof tracks)[number], note: Note | null): string {
  if (!note) return "—";
  const pitch = track === "drums" ? DRUM_LANES[note.pitch]?.code ?? `#${note.pitch}` : midiToName(note.pitch);
  const beat = Math.floor(note.step / 4) + 1;
  return `${pitch} @${beat}.${note.step % 4} ×${note.length} v${note.velocity}`;
}
