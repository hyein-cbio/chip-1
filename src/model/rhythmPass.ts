import { setTriplets, TripletError, tripletsIn, validateTriplet, validateTripletOverlaps } from "./triplets.ts";
import {
  cloneSong,
  type ChannelId,
  createEmptyPattern,
  MAX_ORDER_LENGTH,
  MAX_PATTERNS,
  type Note,
  type Song,
  STEPS_PER_PATTERN,
  type TripletGroup,
  type TripletSlot,
} from "./types.ts";

export interface GlobalNote {
  globalStep: number;
  pitch: number;
  length: number;
  velocity: number;
}

export interface GlobalEvent {
  kind: "note" | "rest" | "triplet";
  group?: TripletGroup;
  globalStep: number;
  length: number;
  pitch: number; // MIDI note for "note", -1 for "rest"
  velocity: number;
}

const STEPS_PER_BAR = STEPS_PER_PATTERN;
const MAX_GLOBAL_STEPS = MAX_PATTERNS * STEPS_PER_BAR;

export class RhythmOverflowError extends Error {
  override name = "RhythmOverflowError";
}

/**
 * Flattens all notes of `channelId` across patterns [0 .. song.patterns.length - 1]
 * into a continuous global step timeline.
 */
export function flattenChannelNotes(song: Song, channelId: ChannelId): GlobalNote[] {
  const out: GlobalNote[] = [];
  let offset = 0;
  for (const pat of song.patterns) {
    for (const n of pat.notes[channelId]) {
      out.push({
        globalStep: offset + n.step,
        pitch: n.pitch,
        length: n.length,
        velocity: n.velocity,
      });
    }
    offset += pat.steps;
  }
  out.sort((a, b) => a.globalStep - b.globalStep);
  return out;
}

/**
 * Flattens notes AND explicit rests (leading rest or gaps between notes created by '0')
 * into an ordered event stream so Rhythm Mode can stamp durations on BOTH notes and rests!
 */
export function flattenChannelEvents(song: Song, channelId: ChannelId): GlobalEvent[] {
  const items: GlobalEvent[] = flattenChannelNotes(song, channelId).map(note => ({ ...note, kind: "note" }));
  song.patterns.forEach((pattern, index) => {
    for (const group of tripletsIn(pattern, channelId)) items.push({ kind: "triplet", group,
      globalStep: index * STEPS_PER_BAR + group.step, length: group.spanSteps, pitch: -1, velocity: 0 });
  });
  items.sort((a, b) => a.globalStep - b.globalStep);
  const events: GlobalEvent[] = [];
  let end = 0;
  for (const item of items) {
    if (item.globalStep > end) events.push({ kind: "rest", globalStep: end, length: item.globalStep - end, pitch: -1, velocity: 0 });
    events.push(item);
    end = Math.max(end, item.globalStep + item.length);
  }
  return events;
}

/**
 * Writes a flattened global note timeline back into `song.patterns`, automatically
 * creating new patterns if notes flow past the existing pattern bank, and ensuring
 * the song order follows the timeline whenever it has room for more entries.
 */
export function scatterChannelNotes(
  song: Song,
  channelId: ChannelId,
  notes: readonly GlobalNote[],
): { highestPattern: number; orderIncomplete: boolean } {
  const overflowing = notes.filter((n) => n.globalStep + n.length > MAX_GLOBAL_STEPS).length;
  if (overflowing > 0) {
    throw new RhythmOverflowError(
      `${overflowing} note(s) would move past pattern P${MAX_PATTERNS} (max ${MAX_PATTERNS} patterns)`,
    );
  }
  const maxStepEnd = notes.reduce((acc, n) => Math.max(acc, n.globalStep + n.length), 0);
  const neededPatterns = Math.max(song.patterns.length, Math.ceil(maxStepEnd / STEPS_PER_BAR));
  while (song.patterns.length < neededPatterns && song.patterns.length < MAX_PATTERNS) {
    song.patterns.push(createEmptyPattern(song.patterns.length));
  }

  for (const pat of song.patterns) {
    pat.notes[channelId] = [];
  }

  let highestTouchedPattern = 0;
  for (const gn of notes) {
    const patIdx = Math.floor(gn.globalStep / STEPS_PER_BAR);
    if (patIdx < 0 || patIdx >= song.patterns.length) continue;
    const pat = song.patterns[patIdx];
    const localStep = gn.globalStep - patIdx * STEPS_PER_BAR;
    const placed: Note = {
      step: localStep,
      pitch: gn.pitch,
      length: Math.max(1, gn.length),
      velocity: gn.velocity,
    };
    pat.notes[channelId].push(placed);
    if (patIdx > highestTouchedPattern) highestTouchedPattern = patIdx;
  }

  for (const pat of song.patterns) {
    pat.notes[channelId].sort((a, b) => a.step - b.step || a.pitch - b.pitch);
  }

  // A note can start in one bar and ring into later bars without creating a new onset.
  const highestPattern = Math.max(highestTouchedPattern, Math.ceil(maxStepEnd / STEPS_PER_BAR) - 1);
  let orderIncomplete = false;
  for (let p = 0; p <= highestPattern; p++) {
    if (song.order.includes(p)) continue;
    if (song.order.length < MAX_ORDER_LENGTH) song.order.push(p);
    else orderIncomplete = true;
  }

  return { highestPattern, orderIncomplete };
}

/** Finds the global event index (note or rest) at or immediately after `(patternIndex, step)`. */
export function findGlobalEventIndex(
  song: Song,
  channelId: ChannelId,
  patternIndex: number,
  step: number,
): number {
  const all = flattenChannelEvents(song, channelId);
  if (all.length === 0) return -1;
  const targetGlobal = patternIndex * STEPS_PER_BAR + step;

  const covering = all.findIndex(
    (e) => targetGlobal >= e.globalStep && targetGlobal < e.globalStep + e.length,
  );
  if (covering >= 0) return covering;

  const next = all.findIndex((e) => e.globalStep >= targetGlobal);
  if (next >= 0) return next;

  return all.length - 1;
}

/** A rest can be edited from a bar boundary inside it without changing the earlier silence. */
export function rhythmEventStart(event: GlobalEvent, restAnchor?: number): number {
  return event.kind === "rest" && restAnchor !== undefined &&
    restAnchor > event.globalStep && restAnchor < event.globalStep + event.length
    ? restAnchor : event.globalStep;
}

export interface RhythmStampResult {
  appliedIndex: number;
  totalEvents: number;
  stampedKind: GlobalEvent["kind"];
  stampedPitch: number;
  stampedLength: number;
  nextIndex: number;
  nextPatternIndex: number;
  nextStep: number;
  spannedMultiBar: boolean;
  orderIncomplete: boolean;
}

/**
 * Stamps `newLength` onto event `#eventIndex` (note OR rest!) in `channelId`,
 * reflowing every subsequent note/rest smoothly across patterns!
 */
export function stampRhythmOnEvent(
  song: Song,
  channelId: ChannelId,
  eventIndex: number,
  newLength: number,
  restAnchor?: number,
  makeTriplet = false,
): RhythmStampResult | null {
  const all = flattenChannelEvents(song, channelId);
  if (all.length === 0) return null;

  const idx = Math.max(0, Math.min(all.length - 1, eventIndex));
  let target = all[idx];
  const start = rhythmEventStart(target, restAnchor);
  const prefixLength = start - target.globalStep;
  const clampedLen = Math.max(1, Math.min(24, newLength));
  let delta = prefixLength + clampedLen - target.length;
  if (makeTriplet) {
    const picked = all.slice(idx, idx + 3);
    const location = `Pattern ${Math.floor(start / STEPS_PER_BAR) + 1}, step ${start % STEPS_PER_BAR + 1}`;
    if (channelId === 3) throw new TripletError(`${location}: triplets require a melodic track`);
    if (picked.length !== 3) throw new TripletError(`${location}: expected 3 slots, got ${picked.length}`);
    if (picked.some((item, i) => item.kind === "triplet" ||
        (i > 0 && picked[i - 1].globalStep + picked[i - 1].length !== item.globalStep))) {
      throw new TripletError(`${location}: select three adjacent notes or rests, without a nested triplet`);
    }
    const slots = picked.map((item): TripletSlot => item.kind === "rest" ? { type: "rest" } :
      { type: "note", pitch: item.pitch, velocity: item.velocity }) as TripletGroup["slots"];
    const group = { step: start % STEPS_PER_BAR, spanSteps: newLength, slots };
    validateTriplet(group, STEPS_PER_BAR, location);
    const end = picked[2].globalStep + picked[2].length;
    delta = start + newLength - end;
    target = { kind: "triplet", group, globalStep: start, length: newLength, pitch: -1, velocity: 0 };
    all.splice(idx, 3, target);
  } else {
    target.length = prefixLength + clampedLen;
  }
  for (let j = idx + 1; j < all.length; j++) all[j].globalStep += delta;

  const { highestPattern, orderIncomplete } = scatterRhythmEvents(song, channelId, all);
  const nextIdx = Math.min(all.length - 1, idx + 1);
  const nextEv = all[nextIdx];
  const nextPatternIndex = Math.min(
    song.patterns.length - 1,
    Math.floor(nextEv.globalStep / STEPS_PER_BAR),
  );
  const nextStep = nextEv.globalStep - nextPatternIndex * STEPS_PER_BAR;

  return {
    appliedIndex: idx,
    totalEvents: all.length,
    stampedKind: target.kind,
    stampedPitch: target.pitch,
    stampedLength: clampedLen,
    nextIndex: idx + 1 < all.length ? idx + 1 : idx,
    nextPatternIndex,
    nextStep,
    spannedMultiBar: highestPattern > 0,
    orderIncomplete,
  };
}

/**
 * Inserts a rest of `restSteps` right before event `#eventIndex`, pushing it
 * and all subsequent notes forward across patterns cleanly.
 */
export function insertRestBeforeEvent(
  song: Song,
  channelId: ChannelId,
  eventIndex: number,
  restSteps: number,
  restAnchor?: number,
): { patternIndex: number; step: number; spannedMultiBar: boolean; orderIncomplete: boolean } | null {
  const all = flattenChannelEvents(song, channelId);
  if (all.length === 0) return null;

  const idx = Math.max(0, Math.min(all.length - 1, eventIndex));
  const pivotStep = rhythmEventStart(all[idx], restAnchor);

  for (const item of all) if (item.globalStep >= pivotStep) item.globalStep += restSteps;
  const { highestPattern, orderIncomplete } = scatterRhythmEvents(song, channelId, all);
  const nextStepGlobal = pivotStep + restSteps;
  const patternIndex = Math.min(
    song.patterns.length - 1,
    Math.floor(nextStepGlobal / STEPS_PER_BAR),
  );
  const step = nextStepGlobal - patternIndex * STEPS_PER_BAR;
  return { patternIndex, step, spannedMultiBar: highestPattern > 0, orderIncomplete };
}

function scatterRhythmEvents(song: Song, channel: ChannelId, events: readonly GlobalEvent[]) {
  const notes = events.filter(e => e.kind === "note");
  const groups = events.filter(e => e.kind === "triplet");
  if (!song.patterns.some(pattern => pattern.triplets) && !groups.length) return scatterChannelNotes(song, channel, notes);
  // Stage all changes, including ORDER, so a moved group crossing a bar cannot leave a partial edit.
  const draft = cloneSong(song);
  const result = scatterChannelNotes(draft, channel, notes);
  if (channel !== 3) {
    for (const pattern of draft.patterns) setTriplets(pattern, channel, []);
    for (const event of groups) {
      const index = Math.floor(event.globalStep / STEPS_PER_BAR);
      const group = { ...event.group!, step: event.globalStep % STEPS_PER_BAR, spanSteps: event.length };
      validateTriplet(group, STEPS_PER_BAR, `Pattern ${index + 1}, step ${group.step + 1}`);
      if (index >= MAX_PATTERNS) throw new RhythmOverflowError(`Triplet would move past pattern P${MAX_PATTERNS}`);
      while (draft.patterns.length <= index) draft.patterns.push(createEmptyPattern(draft.patterns.length));
      const pattern = draft.patterns[index];
      setTriplets(pattern, channel, [...tripletsIn(pattern, channel), group]);
      result.highestPattern = Math.max(result.highestPattern, index);
    }
    for (let index = 0; index <= result.highestPattern; index++) {
      if (draft.order.includes(index)) continue;
      if (draft.order.length < MAX_ORDER_LENGTH) draft.order.push(index);
      else result.orderIncomplete = true;
    }
  }
  validateTripletOverlaps(draft);
  draft.patterns.forEach((pattern, index) => {
    if (!song.patterns[index]) song.patterns.push(pattern);
    else {
      song.patterns[index].notes[channel] = pattern.notes[channel];
      if (channel !== 3) setTriplets(song.patterns[index], channel, [...tripletsIn(pattern, channel)]);
    }
  });
  song.order.splice(0, song.order.length, ...draft.order);
  return result;
}

/** Looks up the pitch of the most recent note strictly before `(patternIndex, step)` across bars! */
export function findPrecedingGlobalPitch(
  song: Song,
  channelId: ChannelId,
  patternIndex: number,
  step: number,
): number | null {
  // Used on every score redraw: stop at the first nonempty bar instead of sorting the entire channel.
  for (let index = patternIndex; index >= 0; index--) {
    const pattern = song.patterns[index];
    const before = index === patternIndex ? step : pattern.steps;
    if (before <= 0) continue;
    let prevPitch: number | null = null;
    let prevStart = -1;
    for (const note of pattern.notes[channelId]) {
      if (note.step < before && note.step >= prevStart) {
        prevStart = note.step;
        prevPitch = note.pitch;
      }
    }
    for (const group of tripletsIn(pattern, channelId)) group.slots.forEach((slot, i) => {
      const start = group.step + i * group.spanSteps / 3;
      if (slot.type === "note" && start < before && start > prevStart) {
        prevStart = start;
        prevPitch = slot.pitch;
      }
    });
    if (prevPitch !== null) return prevPitch;
  }
  return null;
}
