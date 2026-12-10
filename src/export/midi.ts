import path from "node:path";
import { gridPosition, tripletSlotPosition } from "../audio/timing.ts";
import { slugifyTitle, writeExportFile } from "../model/project.ts";
import { tripletRuns, tripletsIn } from "../model/triplets.ts";
import { type Song, STEPS_PER_PATTERN } from "../model/types.ts";

// 120 ticks per sixteenth divides evenly into three, even for the shortest triplet span.
const PPQ = 480;
const TICKS_PER_STEP = PPQ / 4;
const TRACKS = [0, 1, 2, 3] as const;
const MIDI_CHANNELS = [0, 1, 2, 9] as const; // General MIDI percussion uses channel 10 (1-based).
// Kick, snare, clap, tom, closed hat, open hat, vibraslap (placeholder for Laser), crash.
const GM_DRUM_NOTES = [36, 38, 39, 45, 42, 46, 58, 49] as const;

interface MidiNote {
  start: number;
  end: number;
  pitch: number;
  velocity: number;
}

interface MidiEvent {
  tick: number;
  data: readonly number[];
}

function vlq(value: number): number[] {
  const bytes = [value & 0x7f];
  for (value >>>= 7; value > 0; value >>>= 7) bytes.unshift((value & 0x7f) | 0x80);
  return bytes;
}

function trackName(name: string): MidiEvent {
  const text = Buffer.from(name, "utf8");
  return { tick: 0, data: [0xff, 0x03, ...vlq(text.length), ...text] };
}

function trackChunk(events: readonly MidiEvent[], arrangementEnd: number): Buffer {
  const bytes: number[] = [];
  let lastTick = 0;
  for (const { tick, data } of events) {
    bytes.push(...vlq(tick - lastTick), ...data);
    lastTick = tick;
  }
  bytes.push(...vlq(Math.max(0, arrangementEnd - lastTick)), 0xff, 0x2f, 0x00);
  const chunk = Buffer.alloc(8 + bytes.length);
  chunk.write("MTrk", 0);
  chunk.writeUInt32BE(bytes.length, 4);
  chunk.set(bytes, 8);
  return chunk;
}

function noteEvents(notes: MidiNote[], channel: number): MidiEvent[] {
  const previous = new Map<number, MidiNote>();
  const attacks: MidiNote[] = [];
  for (const note of notes.sort((a, b) => a.start - b.start)) {
    const prior = previous.get(note.pitch);
    if (prior?.start === note.start) {
      prior.end = Math.max(prior.end, note.end);
      prior.velocity = Math.max(prior.velocity, note.velocity);
      continue;
    }
    // A MIDI channel/key pair cannot reliably represent overlapping holds of the same key.
    // End the earlier hold at the retrigger so its Note Off cannot silence the new note.
    if (prior) prior.end = Math.min(prior.end, note.start);
    previous.set(note.pitch, note);
    attacks.push(note);
  }
  return attacks.flatMap(({ start, end, pitch, velocity }) => [
    // Velocity 0 would be interpreted as a Note Off, not an editable attack.
    { tick: start, data: [0x90 | channel, pitch, Math.max(1, Math.round(127 * velocity))] },
    { tick: end, data: [0x80 | channel, pitch, 0] },
  ]).sort((a, b) => a.tick - b.tick || a.data[0] - b.data[0] || a.data[1] - b.data[1]);
}

function encodeArrangement(song: Song, order: readonly number[]): Buffer {
  const tracks: MidiNote[][] = TRACKS.map(() => []);
  const tickAt = (step: number) => gridPosition(step, song.swing) * TICKS_PER_STEP;
  for (const [bar, patternIndex] of order.entries()) {
    const pattern = song.patterns[patternIndex];
    const offset = bar * STEPS_PER_PATTERN;
    for (const track of TRACKS) {
      const add = (start: number, end: number, pitch: number, velocity: number) => {
        tracks[track].push({ start: Math.round(start), end: Math.round(end), pitch, velocity });
      };
      for (const note of pattern.notes[track]) {
        const step = offset + note.step;
        add(tickAt(step), tickAt(step + note.length), track === 3 ? GM_DRUM_NOTES[note.pitch] : note.pitch, note.velocity);
      }
      for (const group of tripletsIn(pattern, track)) {
        const start = tickAt(offset + group.step);
        const end = tickAt(offset + group.step + group.spanSteps);
        for (const run of tripletRuns(group)) {
          add(tripletSlotPosition(start, end, run.start), tripletSlotPosition(start, end, run.end), run.pitch, run.velocity);
        }
      }
    }
  }

  const arrangementEnd = order.length * STEPS_PER_PATTERN * TICKS_PER_STEP;
  const tempo = Math.round(60_000_000 / song.bpm);
  const chunks = [trackChunk([
    trackName(song.title),
    { tick: 0, data: [0xff, 0x51, 0x03, tempo >>> 16, (tempo >>> 8) & 0xff, tempo & 0xff] },
    { tick: 0, data: [0xff, 0x58, 0x04, 4, 2, 24, 8] }, // 4/4, quarter-note metronome.
  ], arrangementEnd)];
  for (const track of TRACKS) {
    const events = noteEvents(tracks[track], MIDI_CHANNELS[track]);
    chunks.push(trackChunk([trackName(song.channels[track].name), ...events], arrangementEnd));
  }

  const header = Buffer.alloc(14);
  header.write("MThd", 0);
  header.writeUInt32BE(6, 4);
  header.writeUInt16BE(1, 8);
  header.writeUInt16BE(chunks.length, 10);
  header.writeUInt16BE(PPQ, 12);
  return Buffer.concat([header, ...chunks]);
}

/** Export the editable score, not the chip's sound, envelope, or mixer state. */
export function exportSongToMidi(song: Song, options: { outputPath?: string; dir?: string } = {}) {
  const order = song.order.length ? song.order : [0];
  const midi = encodeArrangement(song, order);
  const filePath = options.outputPath ?? path.join(options.dir ?? path.resolve("exports"), `${slugifyTitle(song.title)}.mid`);
  const replaced = writeExportFile(filePath, midi);
  return { filePath, bars: order.length, bytes: midi.length, replaced };
}
