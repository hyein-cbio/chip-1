import { tripletRuns, tripletsIn } from "../model/triplets.ts";
import type { Pattern } from "../model/types.ts";

/** Step coordinate on the swung grid. Swing does not change the length of a pair. */
export function gridPosition(step: number, swing: number): number {
  return step + (step % 2 === 1 ? swing : 0);
}

/** Unrounded frame on the ordinary swung grid. */
export function gridFrame(step: number, bpm: number, swing: number, sampleRate: number): number {
  return gridPosition(step, swing) * (sampleRate * 15 / Math.max(40, bpm));
}

/** Interpolate from the same endpoints, then round once in the consumer's timebase. */
export function tripletSlotPosition(start: number, end: number, slot: number): number {
  return start + (end - start) * slot / 3;
}

export interface TripletAttack {
  channel: 0 | 1 | 2;
  frame: number;
  endFrame: number;
  pitch: number;
  velocity: number;
}

/** A group shares the grid's endpoints but divides the intervening time evenly. */
export function scheduleTriplets(pattern: Pattern, barStep: number, bpm: number, swing: number, sampleRate: number): TripletAttack[] {
  const attacks: TripletAttack[] = [];
  for (const channel of [0, 1, 2] as const) {
    for (const group of tripletsIn(pattern, channel)) {
      const start = gridFrame(barStep + group.step, bpm, swing, sampleRate);
      const end = gridFrame(barStep + group.step + group.spanSteps, bpm, swing, sampleRate);
      const at = (index: number) => Math.round(tripletSlotPosition(start, end, index));
      for (const run of tripletRuns(group)) {
        attacks.push({ channel, frame: at(run.start), endFrame: at(run.end), pitch: run.pitch, velocity: run.velocity });
      }
    }
  }
  return attacks.sort((a, b) => a.frame - b.frame || a.channel - b.channel);
}
