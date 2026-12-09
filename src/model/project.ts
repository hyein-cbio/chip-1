import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MAX_SONG_FILE_BYTES, normalizeSong, SongFormatError } from "./songSchema.ts";
import { overlapsTriplets, tripletsIn, validateTripletOverlaps } from "./triplets.ts";
import type { ChannelId, Note, Pattern, Song } from "./types.ts";

export const MAX_UNDO_BYTES = 64 * 1024 * 1024;

/**
 * Song history as JSON snapshots: much smaller than object copies and parsed only on Undo or Redo.
 * It keeps up to `maxDepth` steps within `maxBytes`, and always the latest step.
 */
export class UndoStack {
  private past: string[] = [];
  private future: string[] = [];
  private bytes = 0;
  private maxDepth: number;
  private maxBytes: number;
  private serial = 0;

  get revision(): number { return this.serial; }

  constructor(maxDepth = 50, maxBytes = MAX_UNDO_BYTES) {
    this.maxDepth = maxDepth;
    this.maxBytes = maxBytes;
  }

  private record(stack: string[], song: Song): void {
    const json = JSON.stringify(song);
    stack.push(json);
    this.bytes += json.length;
    while (this.past.length > 1 && (this.past.length > this.maxDepth || this.bytes > this.maxBytes)) {
      this.bytes -= this.past.shift()!.length;
    }
  }

  private take(stack: string[]): Song | null {
    const json = stack.pop();
    if (json === undefined) return null;
    this.bytes -= json.length;
    return JSON.parse(json) as Song;
  }

  push(snapshot: Song): void {
    this.serial++;
    for (const json of this.future) this.bytes -= json.length;
    this.future.length = 0;
    this.record(this.past, snapshot);
  }

  undo(current: Song): Song | null {
    const prev = this.take(this.past);
    if (!prev) return null;
    this.serial++;
    this.record(this.future, current);
    return prev;
  }

  redo(current: Song): Song | null {
    const next = this.take(this.future);
    if (!next) return null;
    this.serial++;
    this.record(this.past, current);
    return next;
  }

  clear(): void {
    this.serial++;
    this.past.length = 0;
    this.future.length = 0;
    this.bytes = 0;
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
  if (step < 0 || step + note.length > pattern.steps || overlapsTriplets(pattern, channel, step, note.length)) return false;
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

  if (overlapsTriplets(pattern, channelId, step, 1)) return { added: false };
  const nextGroupStep = tripletsIn(pattern, channelId).find(group => group.step > step)?.step ?? pattern.steps;
  let length = channelId === 3 ? 1 : Math.max(1, Math.min(defaultLength, nextGroupStep - step));

  // Melodic lanes are monophonic. Replace notes at the same step and trim either colliding tail.
  if (channelId !== 3) {
    for (let i = list.length - 1; i >= 0; i--) {
      const other = list[i];
      if (other.step === step) {
        list.splice(i, 1);
      } else if (other.step < step && other.step + other.length > step) {
        other.length = step - other.step;
      } else if (other.step > step && other.step < step + length) {
        length = other.step - step;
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
  const nextStep = pattern.notes[channelId].reduce((next, other) =>
    other.step > note.step ? Math.min(next, other.step) : next,
    tripletsIn(pattern, channelId).find(group => group.step > note.step)?.step ?? pattern.steps);
  // Grow up to the next onset in this bar. A note already held past it (a tie across bars) keeps its length.
  const longest = Math.max(nextStep - note.step, note.length);
  note.length = Math.max(1, Math.min(longest, note.length + delta));
  return note;
}

/** Transposes melodic notes and triplet slots. Changes nothing and returns false if any pitch would leave MIDI 0–127. */
export function transposePitches(patterns: readonly Pattern[], channels: readonly (0 | 1 | 2)[], semitones: number): boolean {
  const pitched = patterns.flatMap((pattern) => channels.flatMap((channel) => [
    ...pattern.notes[channel],
    ...tripletsIn(pattern, channel).flatMap((group) => group.slots.filter((slot) => slot.type === "note")),
  ]));
  if (pitched.some(({ pitch }) => pitch + semitones < 0 || pitch + semitones > 127)) return false;
  for (const item of pitched) item.pitch += semitones;
  return true;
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

function syncDirectory(dir: string): void {
  // Persist the rename itself. Windows cannot open a directory, and some file systems refuse to sync one.
  try {
    const fd = fs.openSync(dir, "r");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {}
}

export function writeFileAtomic(
  target: string,
  data: string | Uint8Array | readonly Uint8Array[],
  shouldReplace?: () => boolean,
): boolean {
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`;
  // Keep the permissions of a file being replaced; a new file gets the umask default.
  const mode = fs.statSync(target, { throwIfNoEntry: false })?.mode;
  const fd = fs.openSync(tmp, "wx");
  try {
    try {
      if (mode !== undefined) fs.fchmodSync(fd, mode & 0o777);
      // A file descriptor writes at its position, so chunks follow each other without being joined first.
      for (const chunk of typeof data === "string" || data instanceof Uint8Array ? [data] : data) fs.writeFileSync(fd, chunk);
      // Flush the bytes before the rename publishes them, so a crash cannot leave an empty file.
      fs.fsyncSync(fd);
    } catch (err) {
      try {
        fs.closeSync(fd);
      } catch {}
      throw err;
    }
    fs.closeSync(fd);
    if (shouldReplace && !shouldReplace()) {
      fs.rmSync(tmp, { force: true });
      return false;
    }
    fs.renameSync(tmp, target);
    syncDirectory(path.dirname(target));
    return true;
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/** Writes an export, replacing an earlier one, and reports whether it replaced a file. */
export function writeExportFile(filePath: string, data: string | Uint8Array | readonly Uint8Array[]): boolean {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const replaced = fs.existsSync(filePath);
  writeFileAtomic(filePath, data);
  return replaced;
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

function matchesSongFileName(filePath: string, dir: string, slug: string): boolean {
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

export interface SongFileRevision {
  readonly filePath: string;
  readonly digest: string;
}

function songFileRevision(filePath: string, bytes: string | Uint8Array): SongFileRevision {
  return { filePath: path.resolve(filePath), digest: crypto.createHash("sha256").update(bytes).digest("hex") };
}

function isCurrentRevision(previous: SongFileRevision): boolean {
  try {
    // A symbolic link may be opened, but is not an entry we should replace on save.
    if (!fs.lstatSync(previous.filePath).isFile()) return false;
    const current = songFileRevision(previous.filePath, readSongFileBytes(previous.filePath));
    return current.digest === previous.digest;
  } catch {
    return false;
  }
}

function serializeSongForFile(song: Song): string {
  validateTripletOverlaps(song);
  const file = { ...song, version: song.patterns.some(pattern => pattern.triplets) ? 2 : 1 };
  const indented = JSON.stringify(file, null, 2);
  if (Buffer.byteLength(indented, "utf8") <= MAX_SONG_FILE_BYTES) return indented;

  const compact = JSON.stringify(file);
  const bytes = Buffer.byteLength(compact, "utf8");
  if (bytes > MAX_SONG_FILE_BYTES) {
    throw new SongFormatError(`file too large: ${bytes} bytes (maximum ${MAX_SONG_FILE_BYTES})`);
  }
  return compact;
}

export function saveSongToFile(
  song: Song,
  dir = path.resolve("songs"),
  previous: SongFileRevision | null = null,
): SongFileRevision {
  const data = serializeSongForFile(song);
  fs.mkdirSync(dir, { recursive: true });
  const slug = slugifyTitle(song.title);
  // Check the original bytes immediately before replacing, not just the filename or title.
  if (previous && matchesSongFileName(previous.filePath, dir, slug) &&
      writeFileAtomic(previous.filePath, data, () => isCurrentRevision(previous))) {
    return songFileRevision(previous.filePath, data);
  }
  return songFileRevision(writeNewFile(dir, slug, SONG_EXT, data), data);
}

export function saveRecoveryCopy(song: Song, dir = path.resolve("songs")): string {
  const data = serializeSongForFile(song);
  fs.mkdirSync(dir, { recursive: true });
  return writeNewFile(dir, `${slugifyTitle(song.title)}-recovered`, SONG_EXT, data);
}

const NOT_REGULAR_FILE = "not a regular file";

function readSongFileBytes(filePath: string): Buffer {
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
    return buf.subarray(0, total);
  } finally {
    fs.closeSync(fd);
  }
}

export function loadSongFromFile(filePath: string): Song;
export function loadSongFromFile(filePath: string, options: { withRevision: true }): {
  song: Song;
  revision: SongFileRevision;
};
export function loadSongFromFile(filePath: string, options?: { withRevision: true }) {
  try {
    const bytes = readSongFileBytes(filePath);
    // Some editors start UTF-8 files with a byte order mark, which JSON does not allow.
    const song = normalizeSong(JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")));
    return options?.withRevision ? { song, revision: songFileRevision(filePath, bytes) } : song;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new SongFormatError(`Invalid CHIP-1 song file: ${filePath} (${reason})`);
  }
}

export function listSavedSongs(dir = path.resolve("songs")): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.name.endsWith(SONG_EXT) && (entry.isFile() || entry.isSymbolicLink()))
      .map((entry) => path.join(dir, entry.name))
      // An empty file is a name reserved by a save that never finished, not a song. Keep entries that cannot be
      // inspected (a broken or unreadable link); opening one explains the problem.
      .filter((filePath) => {
        try {
          return fs.statSync(filePath).size !== 0;
        } catch {
          return true;
        }
      })
      .sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}
