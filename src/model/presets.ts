import { nameToMidi } from "./theory.ts";
import {
  createDefaultChannels,
  createEmptyPattern,
  type Note,
  type Pattern,
  type Song,
} from "./types.ts";

/** Compact helper to author melodic notes: [step, "C5", length?, velocity?] */
function mNotes(entries: readonly [number, string, number?, number?][]): Note[] {
  return entries.map(([step, noteName, length = 2, velocity = 0.85]) => ({
    step,
    pitch: nameToMidi(noteName),
    length,
    velocity,
  }));
}

/** Compact helper for drum hits: K=0, S=1, C=2, T=3, H=4, O=5, Z=6, X=7 */
const DRUM_KEY: Record<string, number> = {
  K: 0, // Kick
  S: 1, // Snare
  C: 2, // Clap
  T: 3, // Tom
  H: 4, // Closed HiHat
  O: 5, // Open HiHat
  Z: 6, // Laser Zap
  X: 7, // Crash
};

function dNotes(lanes: Record<string, string>): Note[] {
  const out: Note[] = [];
  for (const [key, grid] of Object.entries(lanes)) {
    const pitch = DRUM_KEY[key];
    if (pitch === undefined) continue;
    const clean = grid.replace(/\s+/g, "");
    for (let step = 0; step < clean.length; step++) {
      const ch = clean[step];
      if (ch === "x" || ch === "X" || ch === "o" || ch === "O") {
        out.push({
          step,
          pitch,
          length: 1,
          velocity: ch === "X" || ch === "O" ? 1.0 : 0.72,
        });
      }
    }
  }
  return out;
}

function padPatterns(patterns: Pattern[], total = 6): Pattern[] {
  const result = [...patterns];
  while (result.length < total) {
    result.push(createEmptyPattern(result.length));
  }
  return result;
}

/** 1. Overworld Quest — Upbeat classic NES adventure theme (C Major, 136 BPM) */
export function createOverworldQuest(): Song {
  const channels = createDefaultChannels();
  channels[0].duty = 0.5;
  channels[0].style = "lead";
  channels[1].duty = 0.25;
  channels[1].style = "pluck";
  channels[2].style = "bass";
  channels[3].style = "nes";

  // P1: Bright Adventure Hook (C -> G)
  const p1: Pattern = {
    id: "P1",
    name: "Sunny Trail A",
    steps: 16,
    notes: [
      mNotes([
        [0, "E5", 2, 0.92],
        [2, "G5", 2, 0.9],
        [4, "C6", 3, 0.95],
        [7, "B5", 1, 0.8],
        [8, "A5", 2, 0.9],
        [10, "G5", 2, 0.88],
        [12, "E5", 2, 0.86],
        [14, "D5", 2, 0.85],
      ]),
      mNotes([
        [0, "C5", 1, 0.68],
        [2, "E5", 1, 0.65],
        [4, "G5", 1, 0.7],
        [6, "E5", 1, 0.62],
        [8, "B4", 1, 0.68],
        [10, "D5", 1, 0.65],
        [12, "G5", 1, 0.7],
        [14, "D5", 1, 0.62],
      ]),
      mNotes([
        [0, "C3", 2, 0.9],
        [2, "G3", 2, 0.8],
        [4, "C3", 2, 0.9],
        [6, "E3", 2, 0.8],
        [8, "G2", 2, 0.92],
        [10, "D3", 2, 0.8],
        [12, "G2", 2, 0.9],
        [14, "B2", 2, 0.82],
      ]),
      dNotes({
        K: "X... ..x. X... ....",
        S: ".... X... .... X...",
        H: "x.x. x.x. x.x. x.x.",
      }),
    ],
  };

  // P2: Answer Phrase (Am -> F -> G)
  const p2: Pattern = {
    id: "P2",
    name: "Sunny Trail B",
    steps: 16,
    notes: [
      mNotes([
        [0, "C5", 2, 0.92],
        [2, "E5", 2, 0.88],
        [4, "A5", 3, 0.95],
        [7, "G5", 1, 0.84],
        [8, "F5", 2, 0.9],
        [10, "E5", 2, 0.86],
        [12, "D5", 2, 0.9],
        [14, "G5", 2, 0.95],
      ]),
      mNotes([
        [0, "A4", 1, 0.66],
        [2, "C5", 1, 0.65],
        [4, "E5", 1, 0.7],
        [6, "C5", 1, 0.62],
        [8, "A4", 1, 0.68],
        [10, "C5", 1, 0.65],
        [12, "B4", 1, 0.72],
        [14, "D5", 1, 0.75],
      ]),
      mNotes([
        [0, "A2", 2, 0.92],
        [2, "E3", 2, 0.82],
        [4, "A2", 2, 0.9],
        [6, "C3", 2, 0.8],
        [8, "F2", 2, 0.92],
        [10, "C3", 2, 0.82],
        [12, "G2", 2, 0.95],
        [14, "G3", 2, 0.86],
      ]),
      dNotes({
        K: "X... ..x. X..x ....",
        S: ".... X... .... X..x",
        H: "x.x. x.x. x.x. x...",
        O: ".... .... .... ..x.",
      }),
    ],
  };

  // P3: Sky Bridge (F -> G -> Em -> Am)
  const p3: Pattern = {
    id: "P3",
    name: "Sky Bridge",
    steps: 16,
    notes: [
      mNotes([
        [0, "A5", 3, 0.95],
        [3, "G5", 1, 0.82],
        [4, "F5", 2, 0.88],
        [6, "G5", 2, 0.9],
        [8, "B5", 3, 0.96],
        [11, "A5", 1, 0.84],
        [12, "G5", 2, 0.9],
        [14, "E5", 2, 0.86],
      ]),
      mNotes([
        [0, "F5", 2, 0.68],
        [2, "C5", 2, 0.65],
        [4, "A4", 2, 0.68],
        [6, "C5", 2, 0.65],
        [8, "G5", 2, 0.7],
        [10, "D5", 2, 0.65],
        [12, "B4", 2, 0.68],
        [14, "E5", 2, 0.7],
      ]),
      mNotes([
        [0, "F2", 2, 0.92],
        [2, "F3", 2, 0.8],
        [4, "G2", 2, 0.92],
        [6, "G3", 2, 0.8],
        [8, "E2", 2, 0.92],
        [10, "E3", 2, 0.8],
        [12, "A2", 2, 0.92],
        [14, "E3", 2, 0.84],
      ]),
      dNotes({
        X: "X... .... .... ....",
        K: "X... X... X... X...",
        S: ".... X... .... X...",
        H: "..x. ..x. ..x. ..x.",
      }),
    ],
  };

  // P4: Triumphant Turnaround (Dm -> G7 -> C fanfare)
  const p4: Pattern = {
    id: "P4",
    name: "Victory Loop",
    steps: 16,
    notes: [
      mNotes([
        [0, "F5", 2, 0.92],
        [2, "A5", 2, 0.94],
        [4, "G5", 2, 0.92],
        [6, "B5", 2, 0.96],
        [8, "C6", 4, 1.0],
        [12, "G5", 1, 0.85],
        [13, "A5", 1, 0.88],
        [14, "B5", 2, 0.94],
      ]),
      mNotes([
        [0, "D5", 2, 0.68],
        [2, "F5", 2, 0.68],
        [4, "D5", 2, 0.7],
        [6, "F5", 2, 0.7],
        [8, "E5", 4, 0.75],
        [12, "D5", 2, 0.72],
        [14, "G5", 2, 0.76],
      ]),
      mNotes([
        [0, "D3", 2, 0.92],
        [2, "A2", 2, 0.84],
        [4, "G2", 2, 0.94],
        [6, "D3", 2, 0.84],
        [8, "C3", 2, 0.96],
        [10, "G2", 2, 0.86],
        [12, "G2", 2, 0.9],
        [14, "B2", 2, 0.88],
      ]),
      dNotes({
        K: "X... X... X... ....",
        S: ".... X... .... X.xx",
        T: ".... .... .... .x..",
        H: "x.x. x.x. x.x. ....",
        Z: ".... .... X... ....",
      }),
    ],
  };

  return {
    version: 1,
    title: "Overworld Quest",
    chip: "nes",
    bpm: 136,
    swing: 0.04,
    rootNote: 0, // C
    scale: "major",
    channels,
    patterns: padPatterns([p1, p2, p3, p4], 6),
    order: [0, 1, 0, 1, 2, 3],
  };
}

/** 2. Neon Arcade — Driving Mega Man / Synthwave chiptune (A Minor, 130 BPM) */
export function createNeonArcade(): Song {
  const channels = createDefaultChannels();
  channels[0].duty = 0.25;
  channels[0].style = "lead";
  channels[1].duty = 0.125;
  channels[1].style = "staccato";
  channels[2].style = "pluck";
  channels[3].style = "arcade";

  const p1: Pattern = {
    id: "P1",
    name: "Arcade Pulse A",
    steps: 16,
    notes: [
      mNotes([
        [0, "A5", 3, 0.95],
        [3, "G5", 1, 0.84],
        [4, "E5", 2, 0.9],
        [6, "G5", 2, 0.92],
        [8, "C6", 3, 0.96],
        [11, "B5", 1, 0.85],
        [12, "A5", 2, 0.9],
        [14, "E5", 2, 0.86],
      ]),
      mNotes([
        [0, "A4", 1, 0.65], [1, "C5", 1, 0.6], [2, "E5", 1, 0.68], [3, "C5", 1, 0.6],
        [4, "A4", 1, 0.65], [5, "C5", 1, 0.6], [6, "E5", 1, 0.68], [7, "C5", 1, 0.6],
        [8, "F4", 1, 0.65], [9, "A4", 1, 0.6], [10, "C5", 1, 0.68], [11, "A4", 1, 0.6],
        [12, "F4", 1, 0.65], [13, "A4", 1, 0.6], [14, "C5", 1, 0.68], [15, "A4", 1, 0.6],
      ]),
      mNotes([
        [0, "A2", 1, 0.92], [2, "A3", 1, 0.78], [4, "A2", 1, 0.92], [6, "A3", 1, 0.78],
        [8, "F2", 1, 0.92], [10, "F3", 1, 0.78], [12, "F2", 1, 0.92], [14, "F3", 1, 0.78],
      ]),
      dNotes({
        K: "X... X... X... X...",
        S: ".... X... .... X...",
        C: ".... x... .... x...",
        H: "..x. ..x. ..x. ..x.",
        O: ".... .... .... ..x.",
      }),
    ],
  };

  const p2: Pattern = {
    id: "P2",
    name: "Arcade Pulse B",
    steps: 16,
    notes: [
      mNotes([
        [0, "G5", 3, 0.94],
        [3, "E5", 1, 0.84],
        [4, "D5", 2, 0.9],
        [6, "E5", 2, 0.92],
        [8, "G5", 2, 0.94],
        [10, "A5", 2, 0.95],
        [12, "B5", 2, 0.96],
        [14, "G5", 2, 0.9],
      ]),
      mNotes([
        [0, "C5", 1, 0.65], [1, "E5", 1, 0.6], [2, "G5", 1, 0.68], [3, "E5", 1, 0.6],
        [4, "C5", 1, 0.65], [5, "E5", 1, 0.6], [6, "G5", 1, 0.68], [7, "E5", 1, 0.6],
        [8, "G4", 1, 0.65], [9, "B4", 1, 0.6], [10, "D5", 1, 0.68], [11, "B4", 1, 0.6],
        [12, "G4", 1, 0.65], [13, "B4", 1, 0.6], [14, "D5", 1, 0.7], [15, "G5", 1, 0.72],
      ]),
      mNotes([
        [0, "C3", 1, 0.92], [2, "C4", 1, 0.78], [4, "C3", 1, 0.92], [6, "C4", 1, 0.78],
        [8, "G2", 1, 0.92], [10, "G3", 1, 0.78], [12, "G2", 1, 0.92], [14, "E2", 1, 0.86],
      ]),
      dNotes({
        K: "X... X..x X... X...",
        S: ".... X... .... X..x",
        H: "x.x. x.x. x.x. x...",
        Z: ".... .... .... ..x.",
      }),
    ],
  };

  const p3: Pattern = {
    id: "P3",
    name: "Hyper Drop",
    steps: 16,
    notes: [
      mNotes([
        [0, "E6", 2, 0.98],
        [2, "D6", 2, 0.92],
        [4, "C6", 2, 0.94],
        [6, "B5", 2, 0.9],
        [8, "A5", 2, 0.95],
        [10, "C6", 2, 0.94],
        [12, "B5", 2, 0.92],
        [14, "G5", 2, 0.9],
      ]),
      mNotes([
        [0, "A5", 2, 0.72],
        [4, "G5", 2, 0.7],
        [8, "F5", 2, 0.72],
        [12, "E5", 2, 0.74],
      ]),
      mNotes([
        [0, "A2", 2, 0.95], [2, "A2", 1, 0.8], [3, "C3", 1, 0.85],
        [4, "G2", 2, 0.95], [6, "G2", 1, 0.8], [7, "B2", 1, 0.85],
        [8, "F2", 2, 0.95], [10, "F2", 1, 0.8], [11, "A2", 1, 0.85],
        [12, "E2", 2, 0.95], [14, "G2", 2, 0.9],
      ]),
      dNotes({
        X: "X... .... .... ....",
        K: "X..x ..x. X..x ..x.",
        S: ".... X... .... X...",
        H: "xxxx xxxx xxxx xxxx",
      }),
    ],
  };

  return {
    version: 1,
    title: "Neon Arcade",
    chip: "ym2612",
    bpm: 130,
    swing: 0,
    rootNote: 9, // A
    scale: "minor",
    channels,
    patterns: padPatterns([p1, p2, p3], 6),
    order: [0, 1, 0, 1, 2, 2],
  };
}

/** 3. Dungeon Boss — Dramatic Castlevania / Undertale boss theme (D Harmonic Minor, 150 BPM) */
export function createDungeonBoss(): Song {
  const channels = createDefaultChannels();
  channels[0].duty = 0.25;
  channels[0].style = "lead";
  channels[1].duty = 0.5;
  channels[1].style = "staccato";
  channels[2].style = "grit";
  channels[3].style = "nes";

  const p1: Pattern = {
    id: "P1",
    name: "Boss Clash A",
    steps: 16,
    notes: [
      mNotes([
        [0, "D5", 2, 0.96],
        [2, "F5", 2, 0.92],
        [4, "A5", 3, 0.98],
        [7, "Bb5", 1, 0.88],
        [8, "A5", 2, 0.94],
        [10, "G5", 2, 0.9],
        [12, "F5", 2, 0.92],
        [14, "E5", 2, 0.9],
      ]),
      mNotes([
        [0, "D4", 1, 0.72], [2, "A4", 1, 0.68], [4, "D4", 1, 0.72], [6, "F4", 1, 0.68],
        [8, "D4", 1, 0.72], [10, "A4", 1, 0.68], [12, "C#4", 1, 0.74], [14, "A4", 1, 0.7],
      ]),
      mNotes([
        [0, "D2", 2, 0.95], [2, "D3", 1, 0.82], [3, "D2", 1, 0.85],
        [4, "D2", 2, 0.95], [6, "F2", 2, 0.88],
        [8, "Bb2", 2, 0.95], [10, "G2", 2, 0.88],
        [12, "A2", 2, 0.95], [14, "C#3", 2, 0.9],
      ]),
      dNotes({
        K: "X.x. ..x. X.x. ....",
        S: ".... X... .... X..x",
        H: "x.x. x.x. x.x. x.x.",
      }),
    ],
  };

  const p2: Pattern = {
    id: "P2",
    name: "Boss Clash B",
    steps: 16,
    notes: [
      mNotes([
        [0, "D5", 1, 0.94], [1, "E5", 1, 0.88], [2, "F5", 1, 0.92], [3, "G5", 1, 0.9],
        [4, "A5", 2, 0.98], [6, "C#6", 2, 1.0],
        [8, "D6", 3, 1.0], [11, "C#6", 1, 0.9],
        [12, "A5", 2, 0.95], [14, "F5", 2, 0.9],
      ]),
      mNotes([
        [0, "F4", 2, 0.72], [2, "A4", 2, 0.72],
        [4, "A4", 2, 0.75], [6, "G4", 2, 0.75],
        [8, "F4", 2, 0.78], [10, "E4", 2, 0.74],
        [12, "D4", 2, 0.78], [14, "C#4", 2, 0.76],
      ]),
      mNotes([
        [0, "G2", 2, 0.95], [2, "G3", 2, 0.85],
        [4, "A2", 2, 0.96], [6, "A3", 2, 0.88],
        [8, "D2", 2, 0.98], [10, "A2", 2, 0.88],
        [12, "A2", 2, 0.95], [14, "G2", 2, 0.9],
      ]),
      dNotes({
        X: "X... .... X... ....",
        K: "X..x X... X..x ..x.",
        S: ".... X..x .... X.xx",
        T: ".... .... .... .x..",
      }),
    ],
  };

  return {
    version: 1,
    title: "Dungeon Boss",
    chip: "ym2413",
    bpm: 150,
    swing: 0,
    rootNote: 2, // D
    scale: "harmonicMin",
    channels,
    patterns: padPatterns([p1, p2], 6),
    order: [0, 0, 1, 1],
  };
}

/** 4. Starlight Lullaby — Cozy GameBoy evening theme (F Major Pentatonic, 98 BPM) */
export function createStarlightLullaby(): Song {
  const channels = createDefaultChannels();
  channels[0].duty = 0.5;
  channels[0].style = "pluck";
  channels[1].duty = 0.25;
  channels[1].style = "pad";
  channels[1].volume = 0.48;
  channels[2].style = "sub";
  channels[3].style = "gameboy";
  channels[3].volume = 0.55;

  const p1: Pattern = {
    id: "P1",
    name: "Moonbeam A",
    steps: 16,
    notes: [
      mNotes([
        [0, "C6", 3, 0.85],
        [3, "A5", 1, 0.75],
        [4, "G5", 2, 0.8],
        [6, "F5", 2, 0.82],
        [8, "D5", 4, 0.85],
        [12, "F5", 2, 0.8],
        [14, "G5", 2, 0.82],
      ]),
      mNotes([
        [0, "F4", 4, 0.6],
        [4, "A4", 4, 0.6],
        [8, "D4", 4, 0.6],
        [12, "C5", 4, 0.62],
      ]),
      mNotes([
        [0, "F2", 4, 0.88],
        [4, "C3", 4, 0.82],
        [8, "D2", 4, 0.88],
        [12, "A2", 4, 0.82],
      ]),
      dNotes({
        K: "X... .... X... ....",
        H: "..x. ..x. ..x. ..x.",
        S: ".... .... .... x...",
      }),
    ],
  };

  const p2: Pattern = {
    id: "P2",
    name: "Moonbeam B",
    steps: 16,
    notes: [
      mNotes([
        [0, "A5", 3, 0.86],
        [3, "C6", 1, 0.82],
        [4, "D6", 4, 0.9],
        [8, "C6", 2, 0.85],
        [10, "A5", 2, 0.82],
        [12, "G5", 4, 0.84],
      ]),
      mNotes([
        [0, "G4", 4, 0.6],
        [4, "D5", 4, 0.62],
        [8, "C4", 4, 0.6],
        [12, "G4", 4, 0.62],
      ]),
      mNotes([
        [0, "G2", 4, 0.86],
        [4, "D3", 4, 0.82],
        [8, "C3", 4, 0.88],
        [12, "G2", 4, 0.82],
      ]),
      dNotes({
        K: "X... .... X... ....",
        H: "..x. ..x. ..x. ..x.",
        C: ".... x... .... x...",
      }),
    ],
  };

  return {
    version: 1,
    title: "Starlight Lullaby",
    chip: "gameboy",
    bpm: 98,
    swing: 0.08,
    rootNote: 5, // F
    scale: "pentMaj",
    channels,
    patterns: padPatterns([p1, p2], 6),
    order: [0, 1, 0, 1],
  };
}

/** 5. C64 Cyber Run — Iconic Commodore 64 SID 6581 filtered chiptune (E Dorian, 134 BPM) */
export function createC64CyberRun(): Song {
  const channels = createDefaultChannels();
  channels[0].duty = 0.25;
  channels[0].style = "lead";
  channels[1].duty = 0.5;
  channels[1].style = "arp-";
  channels[2].style = "bass";
  channels[3].style = "arcade";

  const p1: Pattern = {
    id: "P1",
    name: "SID Runner A",
    steps: 16,
    notes: [
      mNotes([
        [0, "E5", 2, 0.94],
        [2, "G5", 2, 0.9],
        [4, "B5", 3, 0.96],
        [7, "A5", 1, 0.86],
        [8, "G5", 2, 0.9],
        [10, "F#5", 2, 0.88],
        [12, "E5", 2, 0.9],
        [14, "D5", 2, 0.88],
      ]),
      mNotes([
        [0, "E4", 4, 0.68],
        [4, "G4", 4, 0.68],
        [8, "C4", 4, 0.68],
        [12, "D4", 4, 0.7],
      ]),
      mNotes([
        [0, "E2", 2, 0.94], [2, "E3", 2, 0.82],
        [4, "E2", 2, 0.94], [6, "G2", 2, 0.84],
        [8, "C2", 2, 0.94], [10, "C3", 2, 0.82],
        [12, "D2", 2, 0.94], [14, "D3", 2, 0.84],
      ]),
      dNotes({
        K: "X... X... X... X...",
        S: ".... X... .... X...",
        H: "x.x. x.x. x.x. x.x.",
      }),
    ],
  };

  const p2: Pattern = {
    id: "P2",
    name: "SID Runner B",
    steps: 16,
    notes: [
      mNotes([
        [0, "C6", 3, 0.96],
        [3, "B5", 1, 0.86],
        [4, "A5", 2, 0.92],
        [6, "G5", 2, 0.9],
        [8, "F#5", 2, 0.92],
        [10, "A5", 2, 0.94],
        [12, "B5", 4, 0.98],
      ]),
      mNotes([
        [0, "A4", 4, 0.7],
        [4, "G4", 4, 0.7],
        [8, "F#4", 4, 0.72],
        [12, "B4", 4, 0.74],
      ]),
      mNotes([
        [0, "A2", 2, 0.94], [2, "A3", 2, 0.82],
        [4, "G2", 2, 0.94], [6, "G3", 2, 0.82],
        [8, "F#2", 2, 0.94], [10, "A2", 2, 0.86],
        [12, "B2", 2, 0.96], [14, "B2", 2, 0.9],
      ]),
      dNotes({
        K: "X... X..x X... ....",
        S: ".... X... .... X.xx",
        H: "x.x. x.x. x.x. ....",
        Z: ".... .... X... ....",
      }),
    ],
  };

  return {
    version: 1,
    title: "C64 Cyber Run",
    chip: "sid",
    bpm: 134,
    swing: 0,
    rootNote: 4, // E
    scale: "dorian",
    channels,
    patterns: padPatterns([p1, p2], 6),
    order: [0, 1, 0, 1],
  };
}

/** 6. Blank Canvas — Clean starter song in C Pentatonic Major (impossible to miss!) */
export function createBlankSong(): Song {
  const channels = createDefaultChannels();
  return {
    version: 1,
    title: "Untitled Chip",
    chip: "nes",
    bpm: 128,
    swing: 0,
    rootNote: 0, // C
    scale: "pentMaj",
    channels,
    patterns: padPatterns([createEmptyPattern(0, "Main A")], 6),
    order: [0],
  };
}

export interface SongPreset {
  id: string;
  label: string;
  description: string;
  create: () => Song;
}

export const SONG_PRESETS: readonly SongPreset[] = [
  {
    id: "overworld",
    label: "Overworld Quest · NES 2A03 (C Maj, 136 BPM)",
    description: "Classic Famicom/NES adventure theme on real RP2A03 APU",
    create: createOverworldQuest,
  },
  {
    id: "lullaby",
    label: "Starlight Lullaby · Game Boy DMG (F Pent, 98 BPM)",
    description: "Cozy handheld evening tune on real Game Boy APU + Wave RAM",
    create: createStarlightLullaby,
  },
  {
    id: "neon",
    label: "Neon Arcade · Genesis YM2612 (A Min, 130 BPM)",
    description: "Driving 4-op FM arcade groove on real Mega Drive YM2612",
    create: createNeonArcade,
  },
  {
    id: "boss",
    label: "Dungeon Boss · Yamaha YM2413 FM (D Harm, 150 BPM)",
    description: "Castlevania VRC7 / MSX 2-op FM boss battle + OPLL drums",
    create: createDungeonBoss,
  },
  {
    id: "c64",
    label: "C64 Cyber Run · Commodore 64 SID (E Dor, 134 BPM)",
    description: "Resonant lowpass-filtered SID 6581 lead, chip-arp & bass",
    create: createC64CyberRun,
  },
  {
    id: "blank",
    label: "Blank Canvas · NES 2A03 (C Pent Maj, 128 BPM)",
    description: "Empty score ready for handwritten pen composition!",
    create: createBlankSong,
  },
];
