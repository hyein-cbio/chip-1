import { MAX_NOTE_LENGTH } from "./songSchema.ts";
import { clamp, isPitchInScale, midiToName, mod, SCALE_MAP } from "./theory.ts";
import { TRIPLET_KEYS, TRIPLET_SPANS } from "./triplets.ts";
import { DRUM_LANES, type ChannelId, type Note, type ScaleId, type TripletGroup } from "./types.ts";

export type PitchRelation = "auto" | "up" | "down" | "same";

export interface DurationOption {
  key: string;
  steps: number;
  dottedSteps: number;
  symbol: string;
  beatsLabel: string;
}

/**
 * Left-hand home-row duration system:
 * q = 1/4 beat (16th, 1 step)
 * a = 1/2 beat (8th, 2 steps)       | Option+a / Shift+A = 3 steps (dotted 8th)
 * s = 1 beat   (quarter, 4 steps)   | Option+s / Shift+S = 6 steps (dotted quarter)
 * d = 2 beats  (half, 8 steps)      | Option+d / Shift+D = 12 steps (dotted half)
 * f = 4 beats  (whole, 16 steps)    | Option+f / Shift+F = 24 steps (clamped to pattern steps)
 */
export const DURATION_OPTIONS: readonly DurationOption[] = [
  { key: "q", steps: 1, dottedSteps: 1, symbol: "♬", beatsLabel: "¼" },
  { key: "a", steps: 2, dottedSteps: 3, symbol: "♪", beatsLabel: "½" },
  { key: "s", steps: 4, dottedSteps: 6, symbol: "♩", beatsLabel: "1" },
  { key: "d", steps: 8, dottedSteps: 12, symbol: "○", beatsLabel: "2" },
  { key: "f", steps: 16, dottedSteps: 24, symbol: "◉", beatsLabel: "4" },
];

/** Maps macOS Option+letter Unicode characters back to base key for terminals without Esc+ Alt */
export const MAC_OPTION_DURATION_MAP: Record<string, string> = {
  "œ": "q", // Option+q
  "å": "a", // Option+a
  "ß": "s", // Option+s
  "∂": "d", // Option+d
  "ƒ": "f", // Option+f
};

/** Maps Shift+1..7 symbols to degree 1..7 (+1 sharp accidental) */
export const SHIFT_DEGREE_MAP: Record<string, number> = {
  "!": 1,
  "@": 2,
  "#": 3,
  $: 4,
  "%": 5,
  "^": 6,
  "&": 7,
};

/** Maps macOS Option+1..7 Unicode characters to degree 1..7 (-1 flat accidental) */
export const MAC_OPTION_DEGREE_MAP: Record<string, number> = {
  "¡": 1, // Option+1
  "™": 2, // Option+2
  "£": 3, // Option+3
  "¢": 4, // Option+4
  "∞": 5, // Option+5
  "§": 6, // Option+6
  "¶": 7, // Option+7
};

const MML_MIN_OCTAVE = -1;
const MML_MAX_OCTAVE = 9;

const LETTER_SEMITONE: Record<string, number> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};

/**
 * Returns the 7-note diatonic semitone intervals for degrees 1..7 (도 레 미 파 솔 라 시)
 * corresponding to the active scale. Pentatonic/Chromatic cleanly use Major/Minor 7-note basis
 * so 1..7 ALWAYS correspond to 도 레 미 파 솔 라 시!
 */
export function getDiatonicIntervals(scale: ScaleId): readonly number[] {
  const raw = SCALE_MAP[scale].intervals;
  if (raw.length === 7) return raw;
  if (scale === "pentMin") return SCALE_MAP.minor.intervals;
  return SCALE_MAP.major.intervals;
}

export function durationSymbol(steps: number): string {
  switch (steps) {
    case 1:
      return "♬";
    case 2:
      return "♪";
    case 3:
      return "♪.";
    case 4:
      return "♩";
    case 6:
      return "♩.";
    case 8:
      return "○";
    case 12:
      return "○.";
    case 16:
      return "◉";
    case 24:
      return "◉.";
    default:
      return `${steps}s`;
  }
}

export function toggleDottedDuration(steps: number): number {
  switch (steps) {
    case 2:
      return 3;
    case 3:
      return 2;
    case 4:
      return 6;
    case 6:
      return 4;
    case 8:
      return 12;
    case 12:
      return 8;
    case 16:
      return 24;
    case 24:
      return 16;
    default:
      return steps;
  }
}

/**
 * Returns the 1..7 scale degree + accidental (-1, 0, +1) of a MIDI note relative to (rootNote, scale).
 */
export function midiToRelativeDegree(
  midi: number,
  rootNote: number,
  scale: ScaleId,
): { degree: number; accidental: -1 | 0 | 1 } {
  const intervals = getDiatonicIntervals(scale);
  const rel = mod(midi - rootNote, 12);

  const exactIdx = intervals.indexOf(rel);
  if (exactIdx >= 0) {
    return { degree: exactIdx + 1, accidental: 0 };
  }
  // Check if it's a sharp (+1) of a diatonic degree
  for (let i = 0; i < intervals.length; i++) {
    if ((intervals[i] + 1) % 12 === rel) {
      return { degree: i + 1, accidental: 1 };
    }
  }
  // Otherwise flat (-1)
  for (let i = 0; i < intervals.length; i++) {
    if ((intervals[i] + 11) % 12 === rel) {
      return { degree: i + 1, accidental: -1 };
    }
  }
  return { degree: 1, accidental: 0 };
}

export function formatRelativeDegree(degree: number, accidental: -1 | 0 | 1): string {
  if (accidental === 1) return `${degree}♯`;
  if (accidental === -1) return `${degree}♭`;
  return `${degree}`;
}

/**
 * Resolves a 1..7 relative scale degree (+ optional sharp/flat accidental)
 * using the directional relationship with the previous note!
 *
 * Relations:
 * - "auto" (상식적인 관계):
 *     - degree > prevDegree -> 올라감 (strictly above prevMidi)
 *     - degree < prevDegree -> 내려감 (strictly below prevMidi, e.g. 5 > 3: G5 -> E5)
 *     - degree == prevDegree -> 같음 (same octave/pitch as prevMidi; 4 -> 4♯ moves +1st)
 * - "up" (올라감 ↗):
 *     - Smallest MIDI pitch of target degree strictly > prevMidi
 *       (e.g., 5 [G5] -> [up] 3 = E6, 한 옥타브 위 미!  5 [G5] -> [up] 5 = G6!)
 * - "down" (내려감 ↘):
 *     - Largest MIDI pitch of target degree strictly < prevMidi
 *       (e.g., 3 [E5] -> [down] 5 = G4, 한 옥타브 아래 솔!  5 [G5] -> [down] 5 = G4!)
 * - "same" (같음 ＝):
 *     - Nearest pitch to prevMidi (exact unison when degree == prevDegree)
 */
export function resolveRelativeDegreePitch(
  degree: number,
  accidental: -1 | 0 | 1,
  prevMidi: number | null,
  baseOctave: number,
  relation: PitchRelation,
  rootNote: number,
  scale: ScaleId,
): number | null {
  if (degree < 1 || degree > 7) return null;
  const intervals = getDiatonicIntervals(scale);
  const semiOffset = intervals[degree - 1] + accidental;
  const targetPc = mod(rootNote + semiOffset, 12);

  // First note (no previous note): place in baseOctave (shifted by relation if explicitly requested)
  if (prevMidi === null) {
    let midi = (baseOctave + 1) * 12 + rootNote + semiOffset;
    if (relation === "up") midi += 12;
    else if (relation === "down") midi -= 12;
    return clamp(midi, 24, 96);
  }

  const prevPc = mod(prevMidi, 12);

  if (relation === "auto" || relation === "same") {
    // Nearest pitch matching targetPc within [-6, +6] semitones:
    // - 5(G5) -> 3 = E5 (-3st, 상식적 하행 5 > 3)
    // - 1(C5) -> 7 = B4 (-1st, 도 -> 시 자연 하행: 17654321 = C5 B4 A4 G4 F4 E4 D4 C4!)
    // - 7(B5) -> 1 = C6 (+1st, 시 -> 높은 도 자연 상행!)
    // - same pitch class (incl. enharmonic 6♭ -> 6♭) = 0st (유니즌!)
    let diff = (targetPc - prevPc + 12) % 12;
    if (diff > 6) diff -= 12;
    return clamp(prevMidi + diff, 24, 96);
  }

  if (relation === "up") {
    // Smallest MIDI strictly > prevMidi with pitch class == targetPc
    let diff = (targetPc - prevPc + 12) % 12;
    if (diff === 0) diff = 12; // same pitch class goes UP 1 octave!
    return clamp(prevMidi + diff, 24, 96);
  }

  // relation === "down": Largest MIDI strictly < prevMidi with pitch class == targetPc
  let diff = (prevPc - targetPc + 12) % 12;
  if (diff === 0) diff = 12; // same pitch class goes DOWN 1 octave!
  return clamp(prevMidi - diff, 24, 96);
}

/**
 * Returns 1..7 if `midi` is a diatonic degree in `baseOctave` (for Piano Roll gutter reference).
 */
export function scaleDegreeForMidi(
  midi: number,
  baseOctave: number,
  rootNote: number,
  scale: ScaleId,
): number | null {
  const intervals = getDiatonicIntervals(scale);
  for (let d = 1; d <= 7; d++) {
    const m = (baseOctave + 1) * 12 + rootNote + intervals[d - 1];
    if (m === midi) return d;
  }
  return null;
}

/** Used by MML parser and key-signature helpers */
export function resolveLetterPitch(
  letter: string,
  refMidi: number,
  rootNote: number,
  scale: ScaleId,
  keySignatureAssist = true,
  octaveOffset = 0,
): number | null {
  const baseSemi = LETTER_SEMITONE[letter.toLowerCase()];
  if (baseSemi === undefined) return null;

  let pc = baseSemi;
  if (keySignatureAssist && scale !== "chromatic") {
    const sampleC4 = 60 + baseSemi;
    if (!isPitchInScale(sampleC4, rootNote, scale)) {
      const sharpIn = isPitchInScale(sampleC4 + 1, rootNote, scale);
      const flatIn = isPitchInScale(sampleC4 - 1, rootNote, scale);
      if (sharpIn && !flatIn) pc = (baseSemi + 1) % 12;
      else if (flatIn && !sharpIn) pc = (baseSemi + 11) % 12;
      else if (sharpIn && flatIn) {
        const flatRoots = [5, 10, 3, 8, 1, 2];
        pc = flatRoots.includes(rootNote) ? (baseSemi + 11) % 12 : (baseSemi + 1) % 12;
      }
    }
  }

  const baseOct = Math.floor(refMidi / 12);
  let bestMidi = baseOct * 12 + pc;
  let bestDist = Math.abs(bestMidi - refMidi);
  for (const cand of [(baseOct - 1) * 12 + pc, (baseOct + 1) * 12 + pc]) {
    const dist = Math.abs(cand - refMidi);
    if (dist < bestDist) {
      bestDist = dist;
      bestMidi = cand;
    }
  }
  return clamp(bestMidi + octaveOffset * 12, 24, 96);
}

export interface ScoreToken {
  triplet?: { group: TripletGroup; index: number };
  step: number;
  length: number;
  durationLabel: string;
  pitchLabel: string;
  isRest: boolean;
  beatBoundary: boolean;
}

/**
 * Converts a channel's pattern notes into compact sheet-music notation tokens
 * showing relative degrees (1..7 + ♯/♭) and direction arrows when crossing octaves!
 */
export function buildScoreTokens(
  notes: readonly Note[],
  channelId: ChannelId,
  steps = 16,
  rootNote = 0,
  scale: ScaleId = "major",
  groups: readonly TripletGroup[] = [],
): ScoreToken[] {
  const tokens: ScoreToken[] = [];

  if (channelId === 3) {
    for (let s = 0; s < steps; s++) {
      const hits = notes.filter((n) => n.step === s);
      const beatBoundary = s > 0 && s % 4 === 0;
      if (hits.length === 0) {
        tokens.push({ step: s, length: 1, durationLabel: "", pitchLabel: "·", isRest: true, beatBoundary });
      } else {
        const codes = hits
          .map((h) => String((DRUM_LANES[h.pitch]?.id ?? 0) + 1))
          .join("+");
        tokens.push({ step: s, length: 1, durationLabel: "", pitchLabel: codes, isRest: false, beatBoundary });
      }
    }
    return tokens;
  }

  const sorted = [...notes].sort((a, b) => a.step - b.step);
  let s = 0;
  let prevPitch: number | null = null;
  let prevDeg: number | null = null;

  while (s < steps) {
    const note = sorted.find((n) => n.step === s);
    const beatBoundary = s > 0 && s % 4 === 0;
    const group = groups.find(item => item.step === s);
    if (group) {
      const length = group.spanSteps / 3;
      group.slots.forEach((slot, index) => {
        const relative = slot.type === "note" ? midiToRelativeDegree(slot.pitch, rootNote, scale) : null;
        const key = TRIPLET_KEYS[TRIPLET_SPANS.findIndex(span => span === group.spanSteps)];
        const pitch = relative ? formatRelativeDegree(relative.degree, relative.accidental) : "0";
        tokens.push({ step: s + index * length, length, triplet: { group, index }, beatBoundary: index === 0 && beatBoundary,
          durationLabel: index === 0 ? key + "{" : index === 2 ? "}" : "3",
          pitchLabel: (slot.type === "note" && slot.tie ? "&" : "") + pitch, isRest: slot.type === "rest" });
        if (slot.type === "note" && relative) { prevPitch = slot.pitch; prevDeg = relative.degree; }
      });
      s += group.spanSteps;
    } else if (note) {
      const len = Math.min(note.length, steps - s);
      const { degree, accidental } = midiToRelativeDegree(note.pitch, rootNote, scale);
      let arrow = "";
      if (prevPitch !== null && prevDeg !== null) {
        // Highlight non-default octave leaps with ↗ or ↘!
        if (note.pitch > prevPitch && degree <= prevDeg) {
          arrow = "↗";
        } else if (note.pitch < prevPitch && degree >= prevDeg) {
          arrow = "↘";
        }
      }
      tokens.push({
        step: s,
        length: len,
        durationLabel: durationSymbol(len),
        pitchLabel: `${arrow}${formatRelativeDegree(degree, accidental)}`,
        isRest: false,
        beatBoundary,
      });
      prevPitch = note.pitch;
      prevDeg = degree;
      s += Math.max(1, len);
    } else {
      const nextNote = sorted.find((n) => n.step > s);
      const nextBeat = Math.floor(s / 4) * 4 + 4;
      const nextGroup = groups.find(item => item.step > s);
      const end = Math.min(steps, nextBeat, nextNote?.step ?? steps, nextGroup?.step ?? steps);
      const restLen = Math.max(1, end - s);
      tokens.push({
        step: s,
        length: restLen,
        durationLabel: durationSymbol(restLen),
        pitchLabel: "0",
        isRest: true,
        beatBoundary,
      });
      s = end;
    }
  }

  return tokens;
}

const MML_LENGTH_TOKENS: readonly (readonly [steps: number, token: string])[] = [
  [16, "1"],
  [12, "2."],
  [8, "2"],
  [6, "4."],
  [4, "4"],
  [3, "8."],
  [2, "8"],
  [1, "16"],
];

function splitMmlLengths(steps: number): string[] {
  const out: string[] = [];
  let rem = Math.max(1, Math.round(steps));
  while (rem > 0) {
    const [len, token] = MML_LENGTH_TOKENS.find(([l]) => l <= rem) ?? [1, "16"];
    out.push(token === "8" ? "" : token);
    rem -= len;
  }
  return out;
}

function mmlLenToSteps(lenNum: number, dotted: boolean): number {
  let base: number;
  switch (lenNum) {
    case 1:
      base = 16;
      break;
    case 2:
      base = 8;
      break;
    case 4:
      base = 4;
      break;
    case 8:
      base = 2;
      break;
    case 16:
      base = 1;
      break;
    default:
      base = Math.max(1, Math.round(16 / Math.max(1, lenNum)));
      break;
  }
  return dotted ? Math.min(24, Math.round(base * 1.5)) : base;
}

export function channelToMml(notes: readonly Note[], channelId: ChannelId, steps = 16): string {
  if (channelId === 3) {
    const parts: string[] = [];
    for (let s = 0; s < steps; s++) {
      const hits = notes.filter((n) => n.step === s);
      if (hits.length === 0) {
        parts.push(".");
      } else {
        parts.push(hits.map((h) => DRUM_LANES[h.pitch]?.penKey ?? "k").join("+"));
      }
    }
    return parts.join(" ");
  }

  const sorted = [...notes].sort((a, b) => a.step - b.step);
  if (sorted.length === 0) return "o5 l8 ";

  const tokens: string[] = [];
  let curOct = Math.floor(sorted[0].pitch / 12) - 1;
  tokens.push(`o${curOct}`, "l8");

  let s = 0;
  for (let i = 0; i < sorted.length; i++) {
    const note = sorted[i];
    if (note.step < s || note.step >= steps) continue;
    if (note.step > s) {
      for (const len of splitMmlLengths(note.step - s)) tokens.push(`r${len}`);
      s = note.step;
    }
    const next = sorted.slice(i + 1).find((n) => n.step > note.step);
    const length = Math.max(1, next ? Math.min(note.length, next.step - note.step) : note.length);

    const oct = Math.floor(note.pitch / 12) - 1;
    while (oct > curOct) {
      tokens.push(">");
      curOct++;
    }
    while (oct < curOct) {
      tokens.push("<");
      curOct--;
    }
    const name = midiToName(note.pitch)
      .replace(/-?\d+$/, "")
      .toLowerCase()
      .replace("#", "+");
    const inBar = Math.min(length, steps - note.step);
    const chunks = [...splitMmlLengths(inBar), ...(length > inBar ? splitMmlLengths(length - inBar) : [])];
    tokens.push(chunks.map((len) => `${name}${len}`).join("&"));
    s = note.step + inBar;
  }
  if (s < steps) {
    for (const len of splitMmlLengths(steps - s)) tokens.push(`r${len}`);
  }
  return tokens.join(" ");
}

/** What a parse had to leave out: unknown characters and music past the end of the bar. */
export interface MmlIssues {
  ignored: Set<string>;
  overflow: boolean;
}

export function parseMmlToNotes(
  mml: string,
  channelId: ChannelId,
  steps = 16,
  defaultOctave = 5,
  issues?: MmlIssues,
): Note[] {
  const input = mml.trim();
  if (/[{}]/.test(input)) throw new Error("MML does not support triplet notation.");
  if (!input) return [];

  if (channelId === 3) {
    const keyToLane = new Map(DRUM_LANES.map((d) => [d.penKey.toLowerCase(), d.id]));
    const parts = input.split(/\s+/);
    if (issues && parts.length > steps) issues.overflow = true;
    const out: Note[] = [];
    for (let s = 0; s < Math.min(steps, parts.length); s++) {
      const tok = parts[s].toLowerCase();
      if (tok === "." || tok === "r" || tok === "0" || tok === "-") continue;
      for (const ch of tok.split("+")) {
        const lane = keyToLane.get(ch);
        if (lane !== undefined) {
          out.push({ step: s, pitch: lane, length: 1, velocity: s % 4 === 0 ? 0.96 : 0.82 });
        } else if (ch) {
          issues?.ignored.add(ch);
        }
      }
    }
    return out;
  }

  const out: Note[] = [];
  let octave = defaultOctave;
  let defaultLen = 2;
  let step = 0;
  let tieNext = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i].toLowerCase();
    if (/\s|\|/.test(ch)) {
      i++;
      continue;
    }
    if (ch === ">") {
      octave = clamp(octave + 1, MML_MIN_OCTAVE, MML_MAX_OCTAVE);
      i++;
      continue;
    }
    if (ch === "<") {
      octave = clamp(octave - 1, MML_MIN_OCTAVE, MML_MAX_OCTAVE);
      i++;
      continue;
    }
    if (ch === "&") {
      tieNext = true;
      i++;
      continue;
    }
    if (ch === "o") {
      i++;
      const m = /^-?\d+/.exec(input.slice(i));
      if (m) {
        octave = clamp(parseInt(m[0], 10), MML_MIN_OCTAVE, MML_MAX_OCTAVE);
        i += m[0].length;
      }
      continue;
    }
    if (ch === "l") {
      i++;
      const m = /^(\d+)(\.?)/.exec(input.slice(i));
      if (m) {
        defaultLen = mmlLenToSteps(parseInt(m[1], 10), m[2] === ".");
        i += m[0].length;
      }
      continue;
    }

    if (ch === "r" || ch === "0") {
      if (step >= steps) {
        if (issues) issues.overflow = true;
        break;
      }
      i++;
      const m = /^(\d*)(\.?)/.exec(input.slice(i));
      let len = defaultLen;
      if (m && (m[1] || m[2])) {
        len = m[1]
          ? mmlLenToSteps(parseInt(m[1], 10), m[2] === ".")
          : toggleDottedDuration(defaultLen);
        i += m[0].length;
      }
      step += Math.max(1, len);
      tieNext = false;
      continue;
    }

    const baseSemi = LETTER_SEMITONE[ch];
    if (baseSemi !== undefined) {
      i++;
      let acc = 0;
      if (input[i] === "+" || input[i] === "#") {
        acc = 1;
        i++;
      } else if (input[i] === "-") {
        acc = -1;
        i++;
      }
      const m = /^(\d*)(\.?)/.exec(input.slice(i));
      let len = defaultLen;
      if (m && (m[1] || m[2])) {
        len = m[1]
          ? mmlLenToSteps(parseInt(m[1], 10), m[2] === ".")
          : toggleDottedDuration(defaultLen);
        i += m[0].length;
      }
      const midi = clamp((octave + 1) * 12 + baseSemi + acc, 0, 127);

      const prev = out[out.length - 1];
      if (tieNext && prev && prev.pitch === midi && prev.step + prev.length === step) {
        const extended = Math.min(MAX_NOTE_LENGTH, prev.length + Math.max(1, len));
        step += extended - prev.length;
        prev.length = extended;
      } else {
        if (step >= steps || len > steps - step) {
          if (issues) issues.overflow = true;
          if (step >= steps) break;
        }
        const clampedLen = Math.max(1, Math.min(len, steps - step));
        out.push({
          step,
          pitch: midi,
          length: clampedLen,
          velocity: step % 4 === 0 ? 0.92 : 0.85,
        });
        step += clampedLen;
      }
      tieNext = false;
      continue;
    }
    issues?.ignored.add(input[i]);
    i++;
  }

  return out;
}
