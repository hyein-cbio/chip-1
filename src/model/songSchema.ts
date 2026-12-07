import { SCALE_MAP } from "./theory.ts";
import {
  BASS_STYLES,
  type ChannelConfig,
  type ChannelId,
  createDefaultChannels,
  DRUM_LANES,
  DRUM_STYLES,
  isChipEngineId,
  MAX_ORDER_LENGTH,
  MAX_PATTERNS,
  MELODIC_STYLES,
  type Note,
  type Pattern,
  PULSE_DUTIES,
  type PulseDuty,
  type ScaleId,
  type Song,
  STEPS_PER_PATTERN,
} from "./types.ts";

export const MAX_SONG_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_NOTES_PER_CHANNEL = 256;
export const MAX_NOTE_LENGTH = STEPS_PER_PATTERN * 4;
export const MAX_TITLE_LENGTH = 64;

export class SongFormatError extends Error {
  override name = "SongFormatError";
}

const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export function stripUnsafeText(value: string, keepNewlines = false): string {
  return keepNewlines ? value.split("\n").map((line) => line.replace(UNSAFE_TEXT, "")).join("\n") : value.replace(UNSAFE_TEXT, "");
}

export function sanitizeText(value: unknown, fallback: string, maxLength: number): string {
  if (typeof value !== "string") return fallback;
  const clean = value.normalize("NFC").replace(UNSAFE_TEXT, "").trim();
  return clean ? Array.from(clean).slice(0, maxLength).join("").trim() : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = finiteNumber(value);
  return n === null ? fallback : Math.min(max, Math.max(min, n));
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNumber(value, min, max, fallback));
}

function oneOf<T extends string | number>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function normalizeChannel(raw: unknown, def: ChannelConfig): ChannelConfig {
  const r = isRecord(raw) ? raw : {};
  const styles: readonly string[] =
    def.kind === "pulse" ? MELODIC_STYLES : def.kind === "triangle" ? BASS_STYLES : DRUM_STYLES;
  return {
    id: def.id,
    kind: def.kind,
    name: sanitizeText(r.name, def.name, 16),
    shortName: sanitizeText(r.shortName, def.shortName, 8),
    color: typeof r.color === "string" && HEX_COLOR.test(r.color) ? (r.color as `#${string}`) : def.color,
    dimColor:
      typeof r.dimColor === "string" && HEX_COLOR.test(r.dimColor)
        ? (r.dimColor as `#${string}`)
        : def.dimColor,
    volume: clampNumber(r.volume, 0, 1, def.volume),
    pan: clampNumber(r.pan, -1, 1, def.pan),
    muted: r.muted === true,
    solo: r.solo === true,
    duty: oneOf<PulseDuty>(r.duty, PULSE_DUTIES, def.duty),
    style: oneOf(r.style, styles, def.style) as ChannelConfig["style"],
  };
}

function normalizeNote(raw: unknown, channelId: ChannelId): Note | null {
  if (!isRecord(raw)) return null;
  const step = finiteNumber(raw.step);
  const pitch = finiteNumber(raw.pitch);
  if (step === null || pitch === null) return null;
  const s = Math.round(step);
  const p = Math.round(pitch);
  if (s < 0 || s >= STEPS_PER_PATTERN) return null;
  if (channelId === 3 ? p < 0 || p >= DRUM_LANES.length : p < 0 || p > 127) return null;
  return {
    step: s,
    pitch: p,
    length: channelId === 3 ? 1 : clampInt(raw.length, 1, MAX_NOTE_LENGTH, 1),
    velocity: clampNumber(raw.velocity, 0, 1, 0.88),
  };
}

function normalizePattern(raw: unknown, index: number): Pattern {
  const r = isRecord(raw) ? raw : {};
  const lanes = Array.isArray(r.notes) ? r.notes : [];
  const notes = ([0, 1, 2, 3] as const).map((chId) => {
    const list: unknown[] = Array.isArray(lanes[chId]) ? lanes[chId] : [];
    const out: Note[] = [];
    for (const item of list) {
      if (out.length >= MAX_NOTES_PER_CHANNEL) break;
      const note = normalizeNote(item, chId);
      if (note) out.push(note);
    }
    return out.sort((a, b) => a.step - b.step || a.pitch - b.pitch);
  }) as Pattern["notes"];
  return {
    id: sanitizeText(r.id, `P${index + 1}`, 8),
    name: sanitizeText(r.name, `Pattern ${index + 1}`, 32),
    steps: STEPS_PER_PATTERN,
    notes,
  };
}

export function normalizeSong(raw: unknown): Song {
  if (!isRecord(raw)) throw new SongFormatError("expected a JSON object");
  if (raw.version !== 1) {
    const version = finiteNumber(raw.version);
    throw new SongFormatError(version === null ? "unsupported version (expected 1)" : `unsupported version ${version}`);
  }
  if (!Array.isArray(raw.patterns) || raw.patterns.length === 0) {
    throw new SongFormatError("missing patterns");
  }
  if (!Array.isArray(raw.channels)) throw new SongFormatError("missing channels");

  if (raw.patterns.length > MAX_PATTERNS) {
    throw new SongFormatError(`too many patterns (maximum ${MAX_PATTERNS})`);
  }
  const patterns = raw.patterns.map(normalizePattern);
  const channelsRaw = raw.channels;
  const channels = createDefaultChannels().map((def, i) =>
    normalizeChannel(channelsRaw[i], def),
  ) as Song["channels"];
  const order = (Array.isArray(raw.order) ? raw.order : [])
    .filter((v): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < patterns.length);
  if (order.length > MAX_ORDER_LENGTH) {
    throw new SongFormatError(`too many song order entries (maximum ${MAX_ORDER_LENGTH})`);
  }
  const root = finiteNumber(raw.rootNote);

  return {
    version: 1,
    title: sanitizeText(raw.title, "Untitled Chip", MAX_TITLE_LENGTH),
    chip: isChipEngineId(raw.chip) ? raw.chip : "nes",
    bpm: clampInt(raw.bpm, 60, 240, 120),
    swing: clampNumber(raw.swing, 0, 0.35, 0),
    rootNote: root === null ? 0 : ((Math.round(root) % 12) + 12) % 12,
    scale:
      typeof raw.scale === "string" && Object.hasOwn(SCALE_MAP, raw.scale)
        ? (raw.scale as ScaleId)
        : "major",
    channels,
    patterns,
    order: order.length > 0 ? order : [0],
  };
}
