import { getVisiblePitches } from "./theory.ts";
import type { ChannelId, Note, Song } from "./types.ts";

/**
 * Generates an instant musical chiptune riff/groove for the selected channel
 * that harmonizes cleanly with the song's root key and scale!
 */
export function generateChannelRiff(
  song: Song,
  channelId: ChannelId,
  steps = 16,
  rng: () => number = Math.random,
): Note[] {
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];

  if (channelId === 3) {
    // 8-bit drum groove templates
    const templates = [
      // Classic NES Rock/Adventure
      [
        { pitch: 0, steps: [0, 6, 8], vel: 0.96 },
        { pitch: 1, steps: [4, 12], vel: 0.92 },
        { pitch: 4, steps: [0, 2, 4, 6, 8, 10, 12, 14], vel: 0.68 },
        { pitch: 5, steps: [14], vel: 0.72 },
      ],
      // Four-on-the-floor Arcade
      [
        { pitch: 0, steps: [0, 4, 8, 12], vel: 0.96 },
        { pitch: 1, steps: [4, 12], vel: 0.88 },
        { pitch: 2, steps: [4, 12], vel: 0.65 },
        { pitch: 4, steps: [2, 6, 10, 14], vel: 0.74 },
      ],
      // Syncopated Boss Beat
      [
        { pitch: 0, steps: [0, 3, 8, 10], vel: 0.98 },
        { pitch: 1, steps: [4, 12, 15], vel: 0.92 },
        { pitch: 4, steps: [0, 2, 4, 6, 8, 10, 12, 14], vel: 0.66 },
        { pitch: 3, steps: [13, 14], vel: 0.8 },
      ],
      // Bouncy Chiptune Funk
      [
        { pitch: 0, steps: [0, 7, 10], vel: 0.96 },
        { pitch: 1, steps: [4, 12], vel: 0.92 },
        { pitch: 4, steps: [0, 2, 4, 6, 8, 10, 12, 14], vel: 0.65 },
        { pitch: 6, steps: [15], vel: 0.78 },
      ],
    ];
    const tpl = pick(templates);
    const out: Note[] = [];
    for (const lane of tpl) {
      for (const s of lane.steps) {
        if (s < steps) {
          out.push({ step: s, pitch: lane.pitch, length: 1, velocity: lane.vel });
        }
      }
    }
    return out;
  }

  // Melodic channels: get ascending scale notes in an idiomatic register
  const [minMidi, maxMidi] =
    channelId === 2
      ? [36, 55] // Triangle bass: C2..G3
      : channelId === 1
        ? [55, 76] // Pulse 2 harmony/arp: G3..E5
        : [64, 84]; // Pulse 1 lead: E4..C6

  const scaleAsc = getVisiblePitches(song.rootNote, song.scale, true, minMidi, maxMidi).reverse();
  if (scaleAsc.length < 3) return [];

  if (channelId === 2) {
    // Punchy root-fifth-octave bassline
    const roots = [0, 0, Math.min(3, scaleAsc.length - 1), Math.min(4, scaleAsc.length - 1)];
    const chordSeq = [
      pick(roots),
      pick(roots),
      pick([2, 3, 4].filter((i) => i < scaleAsc.length)),
      pick([0, 4].filter((i) => i < scaleAsc.length)),
    ];
    const out: Note[] = [];
    const octaveJump = rng() > 0.45;
    for (let beat = 0; beat < Math.floor(steps / 4); beat++) {
      const idx = chordSeq[beat % chordSeq.length];
      const basePitch = scaleAsc[idx];
      const stepBase = beat * 4;
      out.push({ step: stepBase, pitch: basePitch, length: 2, velocity: 0.94 });
      if (octaveJump && basePitch + 12 <= 60) {
        out.push({ step: stepBase + 2, pitch: basePitch + 12, length: 2, velocity: 0.8 });
      } else {
        const fifthIdx = Math.min(scaleAsc.length - 1, idx + 2);
        out.push({ step: stepBase + 2, pitch: scaleAsc[fifthIdx], length: 2, velocity: 0.82 });
      }
    }
    return out;
  }

  if (channelId === 1) {
    // Classic 8-bit 16th-note or 8th-note chord arpeggio!
    const fast = rng() > 0.4;
    const stepInc = fast ? 1 : 2;
    const out: Note[] = [];
    for (let half = 0; half < 2; half++) {
      const rootIdx = half === 0 ? 0 : Math.min(scaleAsc.length - 3, pick([2, 3, 4]));
      const triad = [
        scaleAsc[rootIdx],
        scaleAsc[Math.min(scaleAsc.length - 1, rootIdx + 2)],
        scaleAsc[Math.min(scaleAsc.length - 1, rootIdx + 4)],
        scaleAsc[Math.min(scaleAsc.length - 1, rootIdx + 2)],
      ];
      const start = half * (steps / 2);
      const end = start + steps / 2;
      let k = 0;
      for (let s = start; s < end; s += stepInc) {
        out.push({
          step: s,
          pitch: triad[k % triad.length],
          length: stepInc,
          velocity: k % 4 === 0 ? 0.72 : 0.62,
        });
        k++;
      }
    }
    return out;
  }

  // Channel 0: Catchy stepwise + leap chiptune lead melody
  const out: Note[] = [];
  let idx = Math.floor(scaleAsc.length / 2);
  let step = 0;
  while (step < steps) {
    const restChance = step === 0 ? 0 : 0.16;
    if (rng() < restChance) {
      step += 2;
      continue;
    }
    const maxLen = Math.min(4, steps - step);
    const lenChoices = [1, 2, 2, 3, 4].filter((l) => l <= maxLen);
    const length = pick(lenChoices);
    out.push({
      step,
      pitch: scaleAsc[idx],
      length,
      velocity: step % 4 === 0 ? 0.94 : 0.85,
    });
    const delta = pick([-2, -1, -1, 0, 1, 1, 2, 3]);
    idx = Math.max(0, Math.min(scaleAsc.length - 1, idx + delta));
    step += length;
  }
  return out;
}
