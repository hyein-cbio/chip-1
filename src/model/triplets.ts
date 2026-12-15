import { mod } from "./theory.ts";
import { STEPS_PER_PATTERN, type ChannelId, type Pattern, type Song, type TripletGroup, type TripletSlot } from "./types.ts";

export const TRIPLET_SPANS = [1, 2, 4, 8, 16] as const;
export const TRIPLET_KEYS = "qasdf";

export function tripletsIn(pattern: Pattern | undefined, channel: ChannelId): readonly TripletGroup[] {
  return channel === 3 ? [] : pattern?.triplets?.[channel] ?? [];
}

export function setTriplets(pattern: Pattern, channel: 0 | 1 | 2, groups: TripletGroup[]): void {
  if (groups.length || pattern.triplets) {
    (pattern.triplets ??= [[], [], []])[channel] = groups.sort((a, b) => a.step - b.step);
    if (!pattern.triplets.some(lane => lane.length)) delete pattern.triplets;
  }
}

export function patternHasEvents(pattern: Pattern | undefined): boolean {
  return !!pattern && (pattern.notes.some(lane => lane.length > 0) || !!pattern.triplets?.some(lane => lane.length > 0));
}

export function spansOverlap(a: number, aLength: number, b: number, bLength: number): boolean {
  return a < b + bLength && b < a + aLength;
}

export function overlapsTriplets(pattern: Pattern, channel: ChannelId, step: number, length: number): boolean {
  return tripletsIn(pattern, channel).some(group => spansOverlap(step, length, group.step, group.spanSteps));
}

export class TripletError extends Error {
  override name = "TripletError";
}

export function validateTriplet(group: TripletGroup, steps: number, location = `step ${group.step + 1}`): void {
  const invalid = (reason: string): never => { throw new TripletError(`${location}: ${reason}`); };
  if (!Number.isInteger(group.step) || group.step < 0 || !TRIPLET_SPANS.some(span => span === group.spanSteps) ||
      group.step + group.spanSteps > steps) invalid("triplet span must fit inside the bar (1, 2, 4, 8 or 16 steps)");
  if (group.slots.length !== 3) invalid(`expected 3 slots, got ${group.slots.length}`);
  group.slots.forEach((slot, index) => {
    const at = `slot ${index + 1}`;
    if (slot.type === "rest") return;
    if (!Number.isInteger(slot.pitch) || slot.pitch < 0 || slot.pitch > 127 ||
        !Number.isFinite(slot.velocity) || slot.velocity < 0 || slot.velocity > 1) invalid(`${at}: invalid MIDI pitch or velocity`);
    const previous = group.slots[index - 1];
    if (slot.tie && (previous?.type !== "note" || previous.pitch !== slot.pitch)) {
      invalid(`${at}: tie requires an adjacent note of the same MIDI pitch`);
    }
  });
}

/** Check direct overlaps, sustained pattern-bank notes, and every scheduled occurrence (including wrap). */
export function validateTripletOverlaps(song: Song): void {
  if (!song.patterns.some(pattern => pattern.triplets)) return;
  song.patterns.forEach((pattern, index) => {
    for (const channel of [0, 1, 2] as const) {
      const groups = tripletsIn(pattern, channel);
      groups.forEach((group, i) => {
        const location = `Pattern ${index + 1}, track ${channel + 1}, step ${group.step + 1}`;
        validateTriplet(group, pattern.steps, location);
        if (groups.slice(0, i).some(other => spansOverlap(group.step, group.spanSteps, other.step, other.spanSteps))) {
          throw new TripletError(`${location}: triplet overlaps another triplet`);
        }
      });
    }
  });
  function check(sequence: readonly number[], wrap: boolean): void {
    sequence.forEach((slot, bar) => {
      const pattern = song.patterns[slot];
      if (!pattern?.triplets) return;
      for (const channel of [0, 1, 2] as const) {
        const groups = tripletsIn(pattern, channel);
        groups.forEach(group => {
          const location = `${wrap ? "Bar" : "Pattern"} ${bar + 1}, track ${channel + 1}, step ${group.step + 1}`;
          // Ordinary notes can sustain up to four bars. Also check the previous playback cycle.
          for (let back = 0; back <= 4 && (wrap || back <= bar); back++) {
            const from = sequence[mod(bar - back, sequence.length)];
            if (song.patterns[from].notes[channel].some(note =>
              spansOverlap(group.step, group.spanSteps, note.step - back * STEPS_PER_PATTERN, note.length))) {
              throw new TripletError(`${location}: triplet overlaps a note`);
            }
          }
        });
      }
    });
  }
  // Unscheduled patterns are playable as individual loops, too.
  for (let slot = 0; slot < song.patterns.length; slot++) if (song.patterns[slot].triplets) check([slot], true);
  check(song.patterns.map((_, slot) => slot), false);
  check(song.order, true);
}

/** A rest borrows its register from the closest preceding note, then the next note. */
export function tripletPitchReference(group: TripletGroup, index: number): number | undefined {
  const slot = group.slots[index];
  if (slot.type === "note") return slot.pitch;
  return group.slots.slice(0, index).findLast(s => s.type === "note")?.pitch
    ?? group.slots.slice(index + 1).find(s => s.type === "note")?.pitch;
}

/** Parse CHIP-1 degree notation, not MML. Resolve pitches before validating ties. */
export function parseTriplet(text: string, step: number, resolvePitch: (degree: number, slot: number) => number): TripletGroup {
  const match = /^([qasdf])\s*\{([^{}]*)\}$/.exec(text.trim());
  if (!match) throw new TripletError(`step ${step + 1}: expected q/a/s/d/f{…}`);
  const body = match[2];
  const tokens = body.match(/[0-7&]/g) ?? [];
  if (/[^0-7&\s]/.test(body)) throw new TripletError(`step ${step + 1}: use degrees 1–7, rest 0, or tie &`);
  const slots: TripletSlot[] = [];
  let tie = false;
  for (const token of tokens) {
    if (token === "&") {
      if (!slots.length || tie) throw new TripletError(`step ${step + 1}, slot ${slots.length + 1}: misplaced tie`);
      tie = true;
    } else {
      if (token === "0" && tie) throw new TripletError(`step ${step + 1}, slot ${slots.length + 1}: cannot tie to a rest`);
      slots.push(token === "0" ? { type: "rest" } : {
        type: "note", pitch: resolvePitch(Number(token), slots.length), velocity: 0.88, ...(tie ? { tie: true } : {}),
      });
      tie = false;
    }
  }
  if (tie) throw new TripletError(`step ${step + 1}, slot ${slots.length}: trailing tie`);
  const group = { step, spanSteps: TRIPLET_SPANS[TRIPLET_KEYS.indexOf(match[1])], slots } as TripletGroup;
  validateTriplet(group, STEPS_PER_PATTERN);
  return group;
}

/** The source slots stay editable; only consumers use the merged sounding runs. */
export function* tripletRuns(group: TripletGroup) {
  for (let start = 0; start < 3; start++) {
    const slot = group.slots[start];
    if (slot.type !== "note" || slot.tie) continue;
    let end = start + 1;
    while (end < 3) {
      const next = group.slots[end];
      if (next.type !== "note" || !next.tie) break;
      end++;
    }
    yield { start, end, pitch: slot.pitch, velocity: slot.velocity };
  }
}

/** A changed pitch keeps its tie chain by default; breaking detaches just the selected slot. */
export function changeTripletSlot(group: TripletGroup, index: number, slot: TripletSlot, breakTies = false): void {
  const old = group.slots[index];
  const next = group.slots[index + 1];
  const incoming = old.type === "note" && old.tie === true;
  const outgoing = next?.type === "note" && next.tie === true;
  if (slot.type === "rest" || breakTies) {
    if (outgoing) delete next.tie;
    group.slots[index] = slot.type === "note" && breakTies ? { type: "note", pitch: slot.pitch, velocity: slot.velocity } : slot;
    return;
  }
  if (old.type === "note" && old.pitch !== slot.pitch && ((slot.tie ?? incoming) || outgoing)) {
    let first = index;
    while (first > 0) {
      const current = group.slots[first];
      if (current.type !== "note" || !current.tie) break;
      first--;
    }
    let end = index + 1;
    while (end < 3) {
      const current = group.slots[end];
      if (current.type !== "note" || !current.tie) break;
      end++;
    }
    for (let i = first; i < end; i++) {
      const current = group.slots[i];
      if (current.type === "note") current.pitch = slot.pitch;
    }
  }
  const tied = slot.tie ?? incoming;
  group.slots[index] = { type: "note", pitch: slot.pitch, velocity: slot.velocity, ...(tied ? { tie: true } : {}) };
}
