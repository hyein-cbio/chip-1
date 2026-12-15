import { z } from "zod";
import { CHIP_ENGINES, MAX_ORDER_LENGTH } from "../model/types.ts";
import { melodicTracks, tracks } from "./scoreAddress.ts";

export const MAX_PREVIEW_BARS = 8;
const int = (min: number, max: number) => z.number().int().min(min).max(max);
const bar = int(1, MAX_ORDER_LENGTH);
const track = z.enum(tracks);
const pitchMidi = int(0, 127);
const scope = { songId: z.uuid(), revision: int(1, Number.MAX_SAFE_INTEGER) };
const bars = { fromBar: bar, toBar: bar };
const repeat = z.enum(["occurrence", "all_repeats"]).default("occurrence");
const previewId = z.uuid();
const pitchMode = z.enum(["nearest", "octave"]).optional();
const relation = z.enum(["auto", "up", "down", "same"]);
const relative = z.strictObject({
  degree: int(1, 7), accidental: z.literal([-1, 0, 1]).default(0), relation: relation.default("auto"), octave: int(1, 7).optional(),
});
export type RelativePitch = z.output<typeof relative>;
const scoreNote = z.strictObject({
  step: int(0, 15), pitch: z.union([pitchMidi, relative]), length: int(1, 64), velocity: z.number().min(0).max(1),
});
const melodicTrack = z.enum(melodicTracks);
const editNote = z.strictObject({ type: z.literal("edit_note"),
  noteRef: z.string().regex(/^r[1-9]\d{0,15}:\d{1,3}:[012]:\d{1,3}$/).optional(),
  position: z.strictObject({ bar, beat: int(1, 4), substep: int(0, 3).default(0), track: melodicTrack }).optional(),
  set: z.strictObject({ pitchMidi: pitchMidi.optional(), relative: relative.optional(), lengthSteps: int(1, 64).optional() }),
  pitchMode, repeat,
}).refine((v) => (v.noteRef !== undefined) !== (v.position !== undefined), "Specify exactly one noteRef or position")
  .refine(v => v.set.pitchMidi === undefined || !v.set.relative, "Specify only one pitch")
  .refine(v => v.set.pitchMidi !== undefined || v.set.relative || v.set.lengthSteps !== undefined, "Specify a pitch or length");
const tripletPosition = z.strictObject({ bar, beat: int(1, 4), substep: int(0, 3).default(0), track: melodicTrack });
const groupRef = z.string().regex(/^t[1-9]\d{0,15}:\d{1,3}:[012]:\d{1,2}$/);
const slotRef = z.string().regex(/^t[1-9]\d{0,15}:\d{1,3}:[012]:\d{1,2}:[123]$/);
const operation = z.discriminatedUnion("type", [
  editNote,
  z.strictObject({
    type: z.literal("put_triplet"),
    position: tripletPosition,
    notation: z.string().trim().min(1).max(96),
    octave: int(1, 7).default(4), pitchMode,
    relations: z.array(relation).length(3).optional(),
    replace: z.boolean().default(false),
    repeat,
  }),
  z.strictObject({ type: z.literal("resize_triplet"), groupRef, spanSteps: z.literal([1, 2, 4, 8, 16]), repeat }),
  z.strictObject({ type: z.literal("remove_triplet"), groupRef, repeat }),
  z.strictObject({
    type: z.literal("edit_triplet_slot"),
    slotRef, pitchMode,
    set: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("rest") }),
      z.strictObject({
        type: z.literal("note"),
        pitchMidi: pitchMidi.optional(), relative: relative.optional(),
        velocity: z.number().min(0).max(1).optional(),
        tie: z.boolean().optional(),
      }).refine(v => v.pitchMidi === undefined || !v.relative, "Specify only one pitch"),
    ]),
    breakTies: z.boolean().default(false),
    repeat,
  }),
  z.strictObject({ type: z.literal("replace_notes"), bar, track, notes: z.array(scoreNote).max(128), pitchMode, repeat })
    .refine(v => v.track !== "drums" || (!v.pitchMode && v.notes.every(n => typeof n.pitch === "number")), "Drums require lane IDs"),
  z.strictObject({ type: z.literal("transpose_notes"), bar, track: melodicTrack, semitones: int(-24, 24), repeat }),
  z.strictObject({ type: z.literal("append_empty_bars"), count: int(1, MAX_ORDER_LENGTH) }),
  z.strictObject({ type: z.literal("repeat_bar"), bar, count: int(1, MAX_ORDER_LENGTH) }),
  z.strictObject({ type: z.literal("set_tempo"), bpm: int(60, 240) }),
  z.strictObject({ type: z.literal("set_chip"), chip: z.enum(CHIP_ENGINES.map(({ id }) => id)) }),
]);
export type EditNoteOperation = z.output<typeof editNote>;
export type TripletOperation = Extract<
  z.output<typeof operation>,
  { type: "put_triplet" | "resize_triplet" | "remove_triplet" | "edit_triplet_slot" }
>;

export const tools = {
  get_song_context: {
    description:
      "Read the current song and revision IDs, playback order, cursor, and actually selected score note or triplet slot. For a pattern " +
      "reused across bars, ask which candidate occurrence to edit. Optional include: ['engines'] lists chips, licenses, and playable " +
      "MIDI ranges by track.",
    readOnly: true,
    schema: z.strictObject({ include: z.array(z.literal("engines")).max(1).optional() }),
  },
  get_notes: {
    description:
      "Read ordinary notes and triplet groups that start in a 1-based playback bar range (up to 8 bars), optionally on one track. Groups " +
      "include three note/rest/tie slots. A page shares its limit and nextOffset across notes and triplets. References are valid only " +
      "for the returned song and revision.",
    readOnly: true,
    schema: z.strictObject({
      ...scope,
      ...bars,
      track: track.optional(),
      offset: int(0, MAX_PREVIEW_BARS * (4 * 256 + 3 * 16)).default(0),
      limit: int(1, 256).default(128),
    }),
  },
  preview_edit: {
    description:
      "Stage one atomic batch of score changes. edit_note targets a noteRef or onset (1-based bar and beat, substep 0..3) in the base " +
      "revision, changing only pitch and/or length. A reused pattern edits only the specified bar by default. append_empty_bars and " +
      "repeat_bar append to playback ORDER. replace_notes uses 0-based steps; drums require lane IDs. Melodic notes accept MIDI or " +
      "pitch:{degree:1..7, accidental?:-1|0|1, relation?:auto|up|down|same, octave?:1..7}. Resolve in step order from octave 4; " +
      "explicit octave resets the reference. edit_note/edit_triplet_slot accept set.relative instead of pitchMidi, relative to the " +
      "edited pitch. Override per operation with pitchMode: nearest (lead/harmony, up/down force direction) or octave (bass, " +
      "stay in tonic register; up/down shift registers). put_triplet accepts optional relations[3] in slot order and takes a " +
      "position and notation like s{1 0 3} or s{1&1 3}; q/a/s/d/f specify total span, 0 is a rest, & ties adjacent equal pitches. " +
      "Exactly three slots, no bar crossings. replace:true removes only fully covered ordinary notes and replaces a group at the same " +
      "onset. resize_triplet/remove_triplet use groupRef. edit_triplet_slot uses slotRef; changing pitch preserves the tie chain unless " +
      "breakTies:true, which detaches the slot. No changes are applied until the user approves commit_edit.",
    readOnly: false,
    schema: z.strictObject({ ...scope, operations: z.array(operation).min(1).max(24), audition: z.strictObject(bars).optional() }),
  },
  get_preview_details: {
    description:
      "Read individual note and triplet changes and ORDER before/after for this exact preview. Use nextOffset to page; optionally filter " +
      "by playback bar.",
    readOnly: true,
    schema: z.strictObject({
      previewId,
      bar: bar.optional(),
      offset: int(0, MAX_ORDER_LENGTH * 4 * 544).default(0),
      limit: int(1, 128).default(64),
    }),
  },
  analyze_harmony: {
    description:
      "Rank chord candidates by musical key and lead/bass evidence per playback bar. These are suggestions, not identified ground-truth " +
      "chords.",
    readOnly: true,
    schema: z.strictObject({ ...scope, ...bars }),
  },
  propose_accompaniment: {
    description:
      "Stage new monophonic harmony, bass, or both without touching lead/drums. Translate the user's vibe prompt into groove, density, " +
      "cadence, register and optionally an explicit chord per bar. The server does not call another model. Empty target space only by " +
      "default.",
    readOnly: false,
    schema: z.strictObject({
      ...scope,
      ...bars,
      part: z.enum(["harmony", "bass", "both"]),
      chords: z
        .array(z.strictObject({ root: int(0, 11), quality: z.enum(["major", "minor", "diminished", "augmented", "dominant7"]) }))
        .min(1)
        .max(MAX_PREVIEW_BARS)
        .optional(),
      density: z.enum(["sparse", "medium", "busy"]).default("medium"),
      groove: z.enum(["straight", "syncopated", "pedal", "arpeggio"]).default("straight"),
      cadence: z.enum(["none", "resolve"]).default("none"),
      register: z.enum(["low", "middle", "high"]).default("middle"),
      mode: z.enum(["fill", "replace"]).default("fill"),
    }),
  },
  play_preview: {
    description:
      "Audition the original or proposed bars in the connected editor; the regular transport must be stopped. Starts local audio only, " +
      "does not edit the song.",
    readOnly: false,
    schema: z.strictObject({ previewId, version: z.enum(["original", "proposed"]) }),
  },
  commit_edit: {
    description:
      "After starting the proposed audition for this exact previewId, ask the human in the editor to approve it. On approval applies one " +
      "undoable edit without saving. Waits for the human or times out.",
    readOnly: false,
    schema: z.strictObject({ previewId }),
  },
  undo_edit: {
    description: "Undo only the specified MCP edit if it is still the last unchanged edit. Requires confirmation in the editor.",
    readOnly: false,
    schema: z.strictObject({ ...scope, editId: z.uuid() }),
  },
} as const;

export type ToolName = keyof typeof tools;
export type ToolInput<K extends ToolName> = z.output<(typeof tools)[K]["schema"]>;
export type ToolRequest = { [K in ToolName]: { name: K; input: ToolInput<K> } }[ToolName];

export class EditError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function fail(code: string, message: string): never { throw new EditError(code, message); }

export function parseTool(name: unknown, args: unknown): ToolRequest {
  if (typeof name !== "string" || !Object.hasOwn(tools, name)) fail("UNKNOWN_TOOL", "Unknown CHIP-1 tool.");
  const tool = name as ToolName;
  const result = tools[tool].schema.safeParse(args);
  if (!result.success) {
    const issue = result.error.issues[0];
    fail("INVALID_INPUT", `${issue.path.join(".") || tool}: ${issue.message}`);
  }
  return { name: tool, input: result.data } as ToolRequest;
}
