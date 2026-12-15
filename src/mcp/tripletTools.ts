import {
  changeTripletSlot, parseTriplet, spansOverlap, TripletError, tripletPitchReference, tripletsIn, validateTriplet,
} from "../model/triplets.ts";
import type { TripletGroup } from "../model/types.ts";
import { patternAt, resolveScorePitch, type ScoreDraft } from "./music.ts";
import { melodicTracks } from "./scoreAddress.ts";
import { fail, type TripletOperation } from "./tools.ts";

type MelodicChannel = 0 | 1 | 2;

export function describeTriplet(group: TripletGroup, revision: number, bar: number, channel: MelodicChannel, index: number) {
  const groupRef = `t${revision}:${bar}:${channel}:${index}`;
  return { bar, track: melodicTracks[channel], groupRef, step: group.step, spanSteps: group.spanSteps,
    beat: Math.floor(group.step / 4) + 1, substep: group.step % 4,
    slots: group.slots.map((slot, i) => ({ ...slot, slot: i + 1, slotRef: `${groupRef}:${i + 1}` })) };
}

export function editTriplet(draft: ScoreDraft, op: TripletOperation, revision: number): number {
  try {
    if (op.type === "put_triplet") {
      const { bar, beat, substep, track } = op.position;
      const channel = melodicTracks.indexOf(track) as MelodicChannel;
      const pattern = patternAt(draft.song, bar);
      let previous: number | null = null;
      const group = parseTriplet(op.notation, 4 * (beat - 1) + substep, (degree, slot) => {
        previous = resolveScorePitch(draft.song, channel, {
          degree, accidental: 0, relation: op.relations?.[slot] ?? "auto", octave: previous === null ? op.octave : undefined,
        }, previous, op.pitchMode);
        return previous;
      });
      let groups = tripletsIn(pattern, channel);
      if (op.replace) {
        groups = groups.filter(other => other.step !== group.step);
        const end = group.step + group.spanSteps;
        const notes = pattern.notes[channel].filter(note => {
          if (!spansOverlap(note.step, note.length, group.step, group.spanSteps)) return true;
          if (note.step < group.step || note.step + note.length > end) {
            fail("TRIPLET_COLLISION", `Bar ${bar}, ${track}, step ${group.step + 1}: replacement would cut through a note.`);
          }
          return false;
        });
        draft.write(bar, channel, notes, op.repeat);
      }
      draft.writeGroups(bar, channel, [...groups, group], op.repeat);
      return bar;
    }
    const ref = op.type === "edit_triplet_slot" ? op.slotRef : op.groupRef;
    if (!ref.startsWith(`t${revision}:`)) fail("REVISION_CONFLICT", "Read a fresh triplet reference for this revision.");
    const [bar, ch, index, slot] = ref.split(":").slice(1).map(Number);
    const channel = ch as MelodicChannel;
    const original = draft.baseGroup(bar, channel, index);
    const pattern = patternAt(draft.song, bar);
    const groups = tripletsIn(pattern, channel);
    if (op.type === "remove_triplet") draft.writeGroups(bar, channel, groups.filter(group => group !== original), op.repeat);
    else {
      const next = draft.copyGroup(original);
      if (op.type === "resize_triplet") next.spanSteps = op.spanSteps;
      else {
        const i = slot - 1;
        if (op.set.type === "rest") changeTripletSlot(next, i, { type: "rest" });
        else {
          const prior = next.slots[i];
          const pitch = op.set.relative
            ? resolveScorePitch(draft.song, channel, op.set.relative, tripletPitchReference(next, i) ?? null, op.pitchMode)
            : op.set.pitchMidi ?? (prior.type === "note" ? prior.pitch : undefined);
          if (pitch === undefined)
            fail("INVALID_TRIPLET", `Bar ${bar}, slot ${slot}: pitchMidi or relative is required when changing a rest to a note.`);
          if (op.breakTies && op.set.tie) fail("INVALID_TRIPLET", `Bar ${bar}, slot ${slot}: cannot add a tie while breaking ties.`);
          changeTripletSlot(
            next,
            i,
            { type: "note", pitch, velocity: op.set.velocity ?? (prior.type === "note" ? prior.velocity : 0.88) },
            op.breakTies,
          );
          if (op.set.tie !== undefined && !op.breakTies) {
            const edited = next.slots[i];
            if (edited.type === "note") {
              if (op.set.tie) edited.tie = true;
              else delete edited.tie;
            }
          }
        }
      }
      validateTriplet(next, pattern.steps, `Bar ${bar}, ${melodicTracks[channel]}, step ${next.step + 1}`);
      if (JSON.stringify(next) !== JSON.stringify(original))
        draft.writeGroups(
          bar,
          channel,
          groups.map((group) => (group === original ? next : group)),
          op.repeat,
        );
    }
    return bar;
  } catch (err) {
    if (!(err instanceof TripletError)) throw err;
    const where = op.type === "put_triplet" ? `Bar ${op.position.bar}, ${op.position.track}, ` : "";
    fail("INVALID_TRIPLET", where + err.message);
  }
}
