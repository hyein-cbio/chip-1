import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { getChipPitchRange } from "../audio/chipDriver.ts";
import { ChipSynth } from "../audio/synth.ts";
import { renderSongToPcmWithChip } from "../audio/wav.ts";
import { patternHasEvents, tripletsIn } from "../model/triplets.ts";
import {
  CHIP_ENGINES,
  createEmptyPattern,
  STEPS_PER_PATTERN,
  type ChannelId,
  type Note,
  type Pattern,
  type Song,
  type TripletGroup,
} from "../model/types.ts";
import { MAX_SONG_FILE_BYTES } from "../model/songSchema.ts";
import { analyzeHarmony, type BarRange, checkRange, editOneNote, patternAt, proposeParts, resolveScoreNotes, ScoreDraft } from "./music.ts";
import { buildReview, type EditReview, orderEntries, previewPage } from "./review.ts";
import { trackId, tracks } from "./scoreAddress.ts";
import { describeTriplet, editTriplet } from "./tripletTools.ts";
import { EditError, fail, MAX_PREVIEW_BARS, type ToolRequest } from "./tools.ts";

export interface EditorMcpHooks {
  snapshot(): {
    song: Song; documentId: string; historyRevision: number; savedSnapshot: string; activePattern: number; activeChannel: ChannelId;
    cursorStep: number; cursorPitch: number | null; scoreSelection: { pattern: Pattern; channel: ChannelId; note: Note } | null;
    tripletSelection?: { pattern: Pattern; channel: 0 | 1 | 2; group: TripletGroup; index: number } | null;
  };
  apply(song: Song, beforePublish: () => void): Promise<void>;
  undo(): boolean;
  ready(): boolean;
  approve(review: EditReview, signal: AbortSignal): Promise<boolean>;
  canAudition(): boolean;
  audition(pcm: Int16Array, signal: AbortSignal): boolean | Promise<boolean>;
  stopAudition(): void;
}

const noteRef = (revision: number, bar: number, channel: number, index: number) => `r${revision}:${bar}:${channel}:${index}`;

interface Revision { songId: string; revision: number }
interface Preview extends Revision {
  id: string;
  expires: number;
  before: Song;
  after: Song;
  range: BarRange;
  review: EditReview;
}

export class EditorSession {
  private readonly hooks: EditorMcpHooks;
  private current?: { documentId: string; historyRevision: number; json: string; revision: number };
  private readonly previews = new Map<string, Preview>();
  private lastEdit?: Revision & { id: string };
  private approving = false;
  private rendering = false;
  private auditionedProposal?: string;

  constructor(hooks: EditorMcpHooks) { this.hooks = hooks; }

  private read() {
    const { savedSnapshot, ...snapshot } = this.hooks.snapshot();
    const json = JSON.stringify(snapshot.song);
    const old = this.current;
    if (!old || old.documentId !== snapshot.documentId || old.historyRevision !== snapshot.historyRevision || old.json !== json) {
      this.current = {
        documentId: snapshot.documentId,
        historyRevision: snapshot.historyRevision,
        json,
        revision: (old?.revision ?? 0) + 1,
      };
    }
    return { ...snapshot, dirty: json !== savedSnapshot, songId: snapshot.documentId, revision: this.current!.revision };
  }

  private checked(base: Revision) {
    const current = this.read();
    if (current.songId !== base.songId || current.revision !== base.revision)
      fail("REVISION_CONFLICT", "The open song changed. Read its context and make a fresh preview.");
    return current;
  }

  private preview(id: string): Preview {
    const p = this.previews.get(id);
    if (!p || p.expires < performance.now()) fail("PREVIEW_NOT_FOUND", "That preview expired or does not exist.");
    this.checked(p);
    return p;
  }

  private stage(draft: ScoreDraft, base: Revision, range: BarRange, chordPlan?: object[], extendSustain = false) {
    if (this.approving) fail("EDITOR_BUSY", "Finish the pending approval before staging another preview.");
    draft.validate();
    checkRange(draft.song, range);
    if (Buffer.byteLength(JSON.stringify(draft.song)) > MAX_SONG_FILE_BYTES) {
      fail("SONG_SIZE_LIMIT", "The proposed edit would make the song too large to save.");
    }
    const before = structuredClone(draft.base);
    const id = randomUUID();
    const warnings = [...draft.warnings];
    const review = buildReview(before, draft.song, "", warnings);
    const sustained = new Map<number, number>();
    for (const { bar, lanes } of review.bars ?? []) {
      let through = bar;
      for (const lane of lanes) for (const { before, after } of lane.notes) {
        for (const note of [before, after]) {
          if (note) through = Math.max(through, bar + Math.floor((note.step + note.length - 1) / STEPS_PER_PATTERN));
        }
      }
      if (through > bar) sustained.set(bar, through);
    }
    if (extendSustain) {
      range = {
        fromBar: range.fromBar,
        toBar: Math.min(Math.max(range.toBar, ...sustained.values()), draft.song.order.length, range.fromBar + MAX_PREVIEW_BARS - 1),
      };
    }
    review.scope = `#${range.fromBar}–${range.toBar}`;
    if (review.bars?.some(({ bar }) => bar < range.fromBar || bar > range.toBar))
      warnings.push("The edit also changes bars outside the audition range.");
    if ([...sustained].some(([bar, through]) => bar >= range.fromBar && bar <= range.toBar && through > range.toBar)) {
      warnings.push("The audition ends before some edited notes finish sounding.");
    }
    const preview: Preview = { songId: base.songId, revision: base.revision, id, expires: performance.now() + 180_000,
      before, after: draft.song, range, review };
    this.previews.set(id, preview);
    while (this.previews.size > 8) this.previews.delete(this.previews.keys().next().value!);
    // Exact per-note changes are paginated separately so the initial response stays small.
    return { songId: base.songId, revision: base.revision, previewId: id, audition: range,
      bpm: draft.song.bpm, chip: draft.song.chip, summary: review.lines, order: review.order,
      affectedBars: review.bars?.map(({ bar, noteCount, tripletCount }) => ({ bar, noteCount, tripletCount })),
      changeCount: review.bars?.reduce((count, bar) => count + bar.noteCount + bar.tripletCount, 0) ?? 0,
      warnings: warnings.slice(0, 24), chordPlan };
  }

  private async withApproval<T>(review: EditReview, signal: AbortSignal, action: () => T | Promise<T>): Promise<T> {
    if (this.approving || !this.hooks.ready()) fail("EDITOR_BUSY", "Finish the active dialog or gesture in the editor first.");
    this.approving = true;
    try {
      if (signal.aborted) fail("CANCELLED", "The tool call was cancelled.");
      const deadline = performance.now() + 60_000;
      const approval = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
      // Terminal and Electron both use createChip1App's hook, which closes the dialog and settles on abort.
      const approved = await this.hooks.approve(review, approval);
      if (!approved || approval.aborted || performance.now() >= deadline)
        fail("NOT_APPROVED", "The edit was cancelled, declined, or timed out.");
      return await action();
    } finally {
      this.approving = false;
    }
  }

  async run(request: ToolRequest, signal: AbortSignal): Promise<object> {
    switch (request.name) {
      case "get_song_context": {
        const { song, songId, revision, dirty, activePattern, activeChannel, cursorPitch, cursorStep, scoreSelection, tripletSelection } =
          this.read();
        const lastEditId = this.lastEdit?.revision === revision ? this.lastEdit.id : null;
        const order = orderEntries(song);
        const barCandidates = (slot: number) => order.filter(entry => entry.patternSlot === slot + 1).map(entry => entry.bar);
        let selectedNote = null;
        if (scoreSelection) {
          const { pattern, channel, note } = scoreSelection;
          const slot = song.patterns.indexOf(pattern);
          const index = pattern.notes[channel].indexOf(note);
          if (slot >= 0 && index >= 0 && channel !== 3) {
            const candidates = barCandidates(slot).map(bar => ({ bar, noteRef: noteRef(revision, bar, channel, index) }));
            selectedNote = { ...note, track: tracks[channel], patternSlot: slot + 1, patternId: pattern.id,
              beat: Math.floor(note.step / 4) + 1, substep: note.step % 4, candidates,
              noteRef: candidates.length === 1 ? candidates[0].noteRef : null };
          }
        }
        let selectedTriplet = null;
        if (tripletSelection) {
          const { pattern, channel, group, index } = tripletSelection;
          const patternIndex = song.patterns.indexOf(pattern);
          const groupIndex = tripletsIn(pattern, channel).indexOf(group);
          if (patternIndex >= 0 && groupIndex >= 0) {
            const candidates = barCandidates(patternIndex).map(bar => {
              const described = describeTriplet(group, revision, bar, channel, groupIndex);
              return { bar, groupRef: described.groupRef, slotRef: described.slots[index].slotRef };
            });
            selectedTriplet = { ...group, track: tracks[channel], patternSlot: patternIndex + 1, slot: index + 1, candidates,
              groupRef: candidates.length === 1 ? candidates[0].groupRef : null,
              slotRef: candidates.length === 1 ? candidates[0].slotRef : null };
          }
        }
        const engines = request.input.include?.includes("engines") ? CHIP_ENGINES.map(engine => ({ ...engine,
          pitchRanges: Object.fromEntries(([0, 1, 2] as const).map(ch => {
            const [minMidi, maxMidi] = getChipPitchRange(engine.id, ch);
            return [tracks[ch], { minMidi, maxMidi }];
          })),
        })) : undefined;
        return { songId, revision, dirty, lastEditId, title: song.title, bpm: song.bpm, swing: song.swing,
          root: song.rootNote, scale: song.scale, chip: song.chip,
          activePattern: activePattern + 1, activeTrack: tracks[activeChannel], selectedNote, selectedTriplet,
          cursor: { patternSlot: activePattern + 1, track: tracks[activeChannel], step: cursorStep, pitch: cursorPitch,
            beat: Math.floor(cursorStep / 4) + 1, substep: cursorStep % 4, candidateBars: barCandidates(activePattern) },
          tracks: song.channels.map((c, i) => ({ id: tracks[i], name: c.name, muted: c.muted, solo: c.solo })),
          order: order.map(entry => ({ ...entry, name: song.patterns[entry.patternSlot - 1].name })),
          ...(engines ? { engines } : {}) };
      }
      case "get_notes": {
        const input = request.input;
        const { song } = this.checked(input);
        checkRange(song, input);
        const notes: (Note & { bar: number; track: (typeof tracks)[number]; noteRef: string | null; beat: number; substep: number })[] = [];
        const triplets: ReturnType<typeof describeTriplet>[] = [];
        const end = input.offset + input.limit;
        let index = 0;
        const take = () => {
          const at = index++;
          return at >= input.offset && at < end;
        };
        for (let bar = input.fromBar; bar <= input.toBar; bar++) {
          const pattern = patternAt(song, bar);
          for (const ch of [0, 1, 2, 3] as const) {
            if (input.track && input.track !== tracks[ch]) continue;
            for (const [i, n] of pattern.notes[ch].entries()) if (take()) notes.push({ ...n, bar, track: tracks[ch],
              noteRef: ch === 3 ? null : noteRef(input.revision, bar, ch, i), beat: Math.floor(n.step / 4) + 1, substep: n.step % 4 });
            if (ch !== 3) for (const [i, group] of tripletsIn(pattern, ch).entries()) {
              if (take()) triplets.push(describeTriplet(group, input.revision, bar, ch, i));
            }
          }
        }
        return { songId: input.songId, revision: input.revision, notes, triplets, nextOffset: end < index ? end : null };
      }
      case "get_preview_details": {
        const input = request.input;
        const p = this.preview(input.previewId);
        if (input.bar !== undefined && input.bar > Math.max(p.before.order.length, p.after.order.length)) {
          fail("INVALID_RANGE", `Bar ${input.bar} does not exist in either preview version.`);
        }
        return { previewId: p.id, songId: p.songId, revision: p.revision, audition: p.range,
          order: p.review.order ?? null, summary: p.review.lines, warnings: p.review.warnings,
          ...previewPage(p.review, input.bar, input.offset, input.limit) };
      }
      case "preview_edit": {
        const base = this.checked(request.input);
        const ops = request.input.operations;
        const draft = new ScoreDraft(base.song, ops.some(op => op.type === "edit_note" || "groupRef" in op || "slotRef" in op));
        const bars: number[] = [];
        for (const op of ops) {
          switch (op.type) {
            case "set_chip": draft.song.chip = op.chip; break;
            case "set_tempo": draft.song.bpm = op.bpm; break;
            case "append_empty_bars":
            case "repeat_bar": {
              const start = draft.song.order.length + 1;
              if (op.type === "append_empty_bars") draft.appendEmptyBars(op.count);
              else draft.repeatBar(op.bar, op.count);
              bars.push(start, draft.song.order.length);
              break;
            }
            case "edit_note": {
              if (op.noteRef && !op.noteRef.startsWith(`r${base.revision}:`))
                fail("REVISION_CONFLICT", "Read a fresh noteRef for this revision.");
              bars.push(editOneNote(draft, op));
              break;
            }
            case "put_triplet":
            case "resize_triplet":
            case "remove_triplet":
            case "edit_triplet_slot":
              bars.push(editTriplet(draft, op, base.revision));
              break;
            case "replace_notes":
            case "transpose_notes": {
              const ch = trackId(op.track);
              const notes = op.type === "replace_notes"
                ? resolveScoreNotes(draft.song, ch, op.notes, op.pitchMode)
                : patternAt(draft.song, op.bar).notes[ch].map(n => draft.copyNote(n, { pitch: n.pitch + op.semitones }));
              draft.write(op.bar, ch, notes, op.repeat);
              if (op.type === "transpose_notes" && ch !== 3) {
                const groups = tripletsIn(patternAt(draft.song, op.bar), ch).map(group => {
                  const next = draft.copyGroup(group);
                  for (const slot of next.slots) if (slot.type === "note") {
                    slot.pitch += op.semitones;
                    if (slot.pitch < 0 || slot.pitch > 127)
                      fail("INVALID_TRIPLET", `Bar ${op.bar}, ${op.track}: transposition exceeds MIDI range.`);
                  }
                  return next;
                });
                if (op.semitones) draft.writeGroups(op.bar, ch, groups, op.repeat);
              }
              bars.push(op.bar);
              break;
            }
          }
        }
        const globalChange = draft.song.chip !== base.song.chip || draft.song.bpm !== base.song.bpm;
        const firstMusic = globalChange ? base.song.order.findIndex(slot => patternHasEvents(base.song.patterns[slot])) + 1 : 0;
        const firstEdited = bars.length ? Math.min(...bars) : 0;
        const fromBar = firstMusic && firstEdited && firstMusic - firstEdited < MAX_PREVIEW_BARS
          ? Math.min(firstMusic, firstEdited) : firstMusic || firstEdited || 1;
        const through = firstMusic ? Math.max(...bars, Math.min(base.song.order.length, firstMusic + 3))
          : bars.length ? Math.max(...bars) : Math.min(4, draft.song.order.length);
        const toBar = Math.min(through, fromBar + MAX_PREVIEW_BARS - 1);
        return this.stage(draft, base, request.input.audition ?? { fromBar, toBar }, undefined, !request.input.audition);
      }
      case "analyze_harmony": {
        const { song } = this.checked(request.input);
        return { root: song.rootNote, scale: song.scale, bars: analyzeHarmony(song, request.input) };
      }
      case "propose_accompaniment": {
        const base = this.checked(request.input);
        const draft = new ScoreDraft(base.song);
        const plan = proposeParts(draft, request.input);
        const { fromBar, toBar } = request.input;
        return this.stage(draft, base, { fromBar, toBar }, plan);
      }
      case "play_preview": {
        const p = this.preview(request.input.previewId);
        if (this.rendering || this.approving || !this.hooks.ready()) fail("EDITOR_BUSY", "Finish the current action first.");
        if (!this.hooks.canAudition()) fail("AUDIO_UNAVAILABLE", "Audition needs an audio device and stopped playback.");
        const source = request.input.version === "original" ? p.before : p.after;
        // Compare the same timeline even when the proposal appends bars. The original has silence there, plus any lead-in tails.
        const padded: Song = source.order.length >= p.range.toBar ? source : {
          ...source, patterns: [...source.patterns, createEmptyPattern(source.patterns.length)],
          order: [...source.order, ...Array.from({ length: p.range.toBar - source.order.length }, () => source.patterns.length)],
        };
        const fromIndex = p.range.fromBar - 1;
        const leadIn = Math.max(0, fromIndex - 4);
        const sample = { ...padded, order: padded.order.slice(leadIn, p.range.toBar) };
        const counter = fromIndex === leadIn ? null : new ChipSynth({ ...padded, order: padded.order.slice(leadIn, fromIndex) }, leadIn);
        counter?.setPlayMode("song");
        const startSample = 2 * (counter?.getCycleFrameCount() ?? 0);
        counter?.dispose();
        this.rendering = true;
        try {
          const pcm = (await renderSongToPcmWithChip(sample, { signal, timelineStartBar: leadIn })).subarray(startSample);
          if (signal.aborted) fail("CANCELLED", "The tool call was cancelled.");
          this.preview(p.id);
          if (this.approving || !this.hooks.ready()) fail("EDITOR_BUSY", "The editor is no longer ready to audition.");
          if (!await this.hooks.audition(pcm, signal)) fail("AUDIO_UNAVAILABLE", "The audio backend did not start this audition.");
          try {
            if (signal.aborted) fail("CANCELLED", "The tool call was cancelled.");
            this.preview(p.id);
          } catch (err) {
            this.hooks.stopAudition();
            throw err;
          }
          if (request.input.version === "proposed") this.auditionedProposal = p.id;
          else if (this.auditionedProposal !== p.id) this.auditionedProposal = undefined;
          return { previewId: p.id, version: request.input.version, ...p.range };
        } catch (err) {
          if (signal.aborted) fail("CANCELLED", "The tool call was cancelled.");
          throw err;
        } finally {
          this.rendering = false;
        }
      }
      case "commit_edit": {
        const p = this.preview(request.input.previewId);
        if (this.rendering) fail("EDITOR_BUSY", "Wait for the audition to start before requesting approval.");
        if (this.auditionedProposal !== p.id)
          fail("AUDITION_REQUIRED", "Audition this exact preview with version 'proposed' before requesting approval.");
        return this.withApproval(p.review, signal, async () => {
          // Expiry gates opening the dialog; the separate approval deadline governs once it is open.
          this.checked(p);
          await this.hooks.apply(p.after, () => {
            if (signal.aborted) fail("CANCELLED", "The tool call was cancelled.");
            this.checked(p);
            if (!this.hooks.ready()) fail("EDITOR_BUSY", "Finish the active dialog or gesture before applying the edit.");
            this.hooks.stopAudition();
          });
          this.auditionedProposal = undefined;
          this.previews.clear();
          const { songId, revision } = this.read();
          const id = randomUUID();
          this.lastEdit = { songId, revision, id };
          return { songId, revision, editId: id, saved: false };
        });
      }
      case "undo_edit": {
        const input = request.input;
        const check = () => {
          this.checked(input);
          if (input.editId !== this.lastEdit?.id || input.revision !== this.lastEdit.revision)
            fail("UNDO_CONFLICT", "That MCP edit is no longer the latest unchanged edit.");
        };
        check();
        return this.withApproval({ kind: "undo", scope: "", lines: [], warnings: [] }, signal, () => {
          check();
          this.hooks.stopAudition();
          if (!this.hooks.undo()) fail("UNDO_CONFLICT", "There is no matching undo entry.");
          this.auditionedProposal = undefined;
          this.previews.clear();
          this.lastEdit = undefined;
          const { songId, revision } = this.read();
          return { songId, revision, undone: input.editId, saved: false };
        });
      }
      default: throw new EditError("UNKNOWN_TOOL", "Unknown CHIP-1 tool.");
    }
  }
}
