import {
  type ChannelId,
  createEmptyPattern,
  MAX_ORDER_LENGTH,
  MAX_PATTERNS,
  type Note,
  type Song,
  STEPS_PER_PATTERN,
} from "./types.ts";

export interface GlobalNote {
  globalStep: number;
  pitch: number;
  length: number;
  velocity: number;
}

export interface GlobalEvent {
  kind: "note" | "rest";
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
    const sorted = [...pat.notes[channelId]].sort((a, b) => a.step - b.step);
    for (const n of sorted) {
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
  const notes = flattenChannelNotes(song, channelId);
  if (notes.length === 0) return [];

  const events: GlobalEvent[] = [];
  if (notes[0].globalStep > 0) {
    events.push({
      kind: "rest",
      globalStep: 0,
      length: notes[0].globalStep,
      pitch: -1,
      velocity: 0,
    });
  }

  for (let i = 0; i < notes.length; i++) {
    const cur = notes[i];
    events.push({
      kind: "note",
      globalStep: cur.globalStep,
      length: cur.length,
      pitch: cur.pitch,
      velocity: cur.velocity,
    });
    if (i + 1 < notes.length) {
      const end = cur.globalStep + cur.length;
      const gap = notes[i + 1].globalStep - end;
      if (gap > 0) {
        events.push({
          kind: "rest",
          globalStep: end,
          length: gap,
          pitch: -1,
          velocity: 0,
        });
      }
    }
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
  stampedKind: "note" | "rest";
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
): RhythmStampResult | null {
  const all = flattenChannelEvents(song, channelId);
  if (all.length === 0) return null;

  const idx = Math.max(0, Math.min(all.length - 1, eventIndex));
  const target = all[idx];
  const prefixLength = rhythmEventStart(target, restAnchor) - target.globalStep;
  const clampedLen = Math.max(1, Math.min(24, newLength));
  const delta = prefixLength + clampedLen - target.length;

  target.length = prefixLength + clampedLen;
  for (let j = idx + 1; j < all.length; j++) {
    all[j].globalStep = Math.max(0, all[j].globalStep + delta);
  }

  const onlyNotes: GlobalNote[] = all
    .filter((e) => e.kind === "note")
    .map((e) => ({
      globalStep: e.globalStep,
      pitch: e.pitch,
      length: e.length,
      velocity: e.velocity,
    }));

  const { highestPattern, orderIncomplete } = scatterChannelNotes(song, channelId, onlyNotes);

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

  const notes = flattenChannelNotes(song, channelId);
  for (const n of notes) {
    if (n.globalStep >= pivotStep) {
      n.globalStep += restSteps;
    }
  }

  const { highestPattern, orderIncomplete } = scatterChannelNotes(song, channelId, notes);
  const nextStepGlobal = pivotStep + restSteps;
  const patternIndex = Math.min(
    song.patterns.length - 1,
    Math.floor(nextStepGlobal / STEPS_PER_BAR),
  );
  const step = nextStepGlobal - patternIndex * STEPS_PER_BAR;
  return { patternIndex, step, spannedMultiBar: highestPattern > 0, orderIncomplete };
}

/** Looks up the pitch of the most recent note strictly before `(patternIndex, step)` across bars! */
export function findPrecedingGlobalPitch(
  song: Song,
  channelId: ChannelId,
  patternIndex: number,
  step: number,
): number | null {
  const all = flattenChannelNotes(song, channelId);
  const curGlobal = patternIndex * STEPS_PER_BAR + step;
  let prevPitch: number | null = null;
  for (const n of all) {
    if (n.globalStep < curGlobal) {
      prevPitch = n.pitch;
    } else {
      break;
    }
  }
  return prevPitch;
}
