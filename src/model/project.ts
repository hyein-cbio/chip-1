import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MAX_SONG_FILE_BYTES, normalizeSong, SongFormatError } from "./songSchema.ts";
import { cloneSong, type ChannelId, type Note, type Pattern, type Song } from "./types.ts";

export class UndoStack {
  private past: Song[] = [];
  private future: Song[] = [];
  private maxDepth: number;

  constructor(maxDepth = 50) {
    this.maxDepth = maxDepth;
  }

  push(snapshot: Song): void {
    this.past.push(cloneSong(snapshot));
    if (this.past.length > this.maxDepth) {
      this.past.shift();
    }
    this.future.length = 0;
  }

  undo(current: Song): Song | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(cloneSong(current));
    return prev;
  }

  redo(current: Song): Song | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(cloneSong(current));
    return next;
  }

  clear(): void {
    this.past.length = 0;
    this.future.length = 0;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }
}

/** Finds a note whose span [step, step + length) covers (step, pitch). */
export function findNoteAt(notes: readonly Note[], step: number, pitch: number): Note | undefined {
  return notes.find((n) => n.pitch === pitch && step >= n.step && step < n.step + n.length);
}

/** Check the full destination span without trimming or replacing another note. */
export function canMoveNote(
  pattern: Pattern, channel: ChannelId, note: Note, step: number, pitch: number,
): boolean {
  if (step < 0 || step + note.length > pattern.steps) return false;
  const notes = pattern.notes[channel];
  return notes.includes(note) && !notes.some((other) =>
    other !== note &&
    (channel !== 3 || pitch === other.pitch) &&
    step < other.step + other.length && other.step < step + note.length,
  );
}

/**
 * Toggles a note at (step, pitch) on a channel.
 * Returns { added: true, note } if placed, or { added: false } if removed.
 */
export function toggleNoteInPattern(
  pattern: Pattern,
  channelId: ChannelId,
  step: number,
  pitch: number,
  defaultLength: number,
): { added: boolean; note?: Note } {
  const list = pattern.notes[channelId];
  const existingIdx = list.findIndex(
    (n) => n.pitch === pitch && step >= n.step && step < n.step + n.length,
  );
  if (existingIdx >= 0) {
    list.splice(existingIdx, 1);
    return { added: false };
  }

  const length = channelId === 3 ? 1 : Math.max(1, Math.min(defaultLength, pattern.steps - step));

  // For monophonic melodic channels (0, 1, 2), remove overlapping notes at the exact same start step
  // so it sounds authentically like a 1-voice-per-channel NES/GameBoy chip (and trim colliding tails).
  if (channelId !== 3) {
    for (let i = list.length - 1; i >= 0; i--) {
      const other = list[i];
      if (other.step === step) {
        list.splice(i, 1);
      } else if (other.step < step && other.step + other.length > step) {
        other.length = step - other.step;
      } else if (other.step > step && other.step < step + length) {
        // Trim new note length so it doesn't collide with next note
      }
    }
  }

  const note: Note = {
    step,
    pitch,
    length,
    velocity: 0.88,
  };
  list.push(note);
  list.sort((a, b) => a.step - b.step || a.pitch - b.pitch);
  return { added: true, note };
}

export function adjustNoteLength(
  pattern: Pattern,
  channelId: ChannelId,
  step: number,
  pitch: number,
  delta: number,
): Note | null {
  if (channelId === 3) return null;
  const note = findNoteAt(pattern.notes[channelId], step, pitch);
  if (!note) return null;
  const maxLen = pattern.steps - note.step;
  note.length = Math.max(1, Math.min(maxLen, note.length + delta));
  return note;
}

/** Remove a pattern slot and reindex surviving ORDER entries without changing their sequence. */
export function deletePatternFromSong(song: Song, index: number): boolean {
  if (song.patterns.length <= 1 || !song.patterns[index]) return false;
  song.patterns.splice(index, 1);
  for (let i = index; i < song.patterns.length; i++) {
    const pattern = song.patterns[i];
    // Update generated labels, not names or IDs supplied by a song author.
    if (pattern.id === `P${i + 2}`) pattern.id = `P${i + 1}`;
    if (pattern.name === `Pattern ${i + 2}`) pattern.name = `Pattern ${i + 1}`;
  }
  const order = song.order.filter((pattern) => pattern !== index).map((pattern) =>
    pattern > index ? pattern - 1 : pattern,
  );
  song.order = order.length ? order : [0];
  return true;
}

const SONG_EXT = ".chip.json";
const MAX_SLUG_LENGTH = 48;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

export function slugifyTitle(title: string): string {
  const slug = Array.from(
    title
      .normalize("NFC")
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, ""),
  )
    .slice(0, MAX_SLUG_LENGTH)
    .join("")
    .replace(/-+$/g, "");
  if (!slug) return "untitled-chip";
  return WINDOWS_RESERVED.test(slug) ? `${slug}-song` : slug;
}

export function writeFileAtomic(target: string, data: string | Uint8Array): void {
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`;
  const fd = fs.openSync(tmp, "wx");
  try {
    try {
      fs.writeFileSync(fd, data);
    } catch (err) {
      try {
        fs.closeSync(fd);
      } catch {}
      throw err;
    }
    fs.closeSync(fd);
    fs.renameSync(tmp, target);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

export function reserveUniquePath(dir: string, base: string, ext: string): string {
  for (let n = 1; n <= 9999; n++) {
    const candidate = path.join(dir, n === 1 ? `${base}${ext}` : `${base}-${n}${ext}`);
    try {
      fs.closeSync(fs.openSync(candidate, "wx"));
      return candidate;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
  throw new Error(`No free file name for ${base}${ext} in ${dir}`);
}

function isOwnSongFile(filePath: string, dir: string, slug: string): boolean {
  if (path.resolve(path.dirname(filePath)) !== path.resolve(dir)) return false;
  const name = path.basename(filePath);
  if (!name.endsWith(SONG_EXT)) return false;
  const base = name.slice(0, -SONG_EXT.length);
  return base === slug || (base.startsWith(`${slug}-`) && /^\d+$/.test(base.slice(slug.length + 1)));
}

function writeNewFile(dir: string, base: string, ext: string, data: string): string {
  const fullPath = reserveUniquePath(dir, base, ext);
  try {
    writeFileAtomic(fullPath, data);
  } catch (err) {
    fs.rmSync(fullPath, { force: true });
    throw err;
  }
  return fullPath;
}

export function saveSongToFile(
  song: Song,
  dir = path.resolve("songs"),
  previousPath: string | null = null,
): string {
  fs.mkdirSync(dir, { recursive: true });
  const slug = slugifyTitle(song.title);
  const data = JSON.stringify(song, null, 2);
  if (previousPath && isOwnSongFile(previousPath, dir, slug)) {
    writeFileAtomic(previousPath, data);
    return previousPath;
  }
  return writeNewFile(dir, slug, SONG_EXT, data);
}

export function saveRecoveryCopy(song: Song, dir = path.resolve("songs")): string {
  fs.mkdirSync(dir, { recursive: true });
  return writeNewFile(dir, `${slugifyTitle(song.title)}-recovered`, SONG_EXT, JSON.stringify(song, null, 2));
}

const NOT_REGULAR_FILE = "not a regular file";

function readSongFileText(filePath: string): string {
  if (!fs.statSync(filePath).isFile()) throw new SongFormatError(NOT_REGULAR_FILE);
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new SongFormatError(NOT_REGULAR_FILE);
    if (stat.size > MAX_SONG_FILE_BYTES) throw new SongFormatError(`file too large: ${stat.size} bytes`);
    const buf = Buffer.alloc(MAX_SONG_FILE_BYTES + 1);
    let total = 0;
    while (total < buf.length) {
      const n = fs.readSync(fd, buf, total, buf.length - total, null);
      if (n === 0) break;
      total += n;
    }
    if (total > MAX_SONG_FILE_BYTES) {
      throw new SongFormatError(`file too large: more than ${MAX_SONG_FILE_BYTES} bytes`);
    }
    return buf.toString("utf8", 0, total);
  } finally {
    fs.closeSync(fd);
  }
}

export function loadSongFromFile(filePath: string): Song {
  try {
    return normalizeSong(JSON.parse(readSongFileText(filePath)));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new SongFormatError(`Invalid CHIP-1 song file: ${filePath} (${reason})`);
  }
}

export function listSavedSongs(dir = path.resolve("songs")): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(SONG_EXT))
    .sort()
    .map((f) => path.join(dir, f));
}
