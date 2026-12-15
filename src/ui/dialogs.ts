import path from "node:path";
import {
  center,
  Dialog,
  type Frame,
  Input,
  inset,
  type Key,
  Listbox,
  matchesShortcut,
  paint,
  ScrollArea,
  split,
  text,
  Tree,
  truncate,
  widthOf,
  wrap,
} from "tui";
import { isLocale } from "../i18n/index.ts";
import { labelNote, labelTriplet } from "../mcp/review.ts";
import { type MmlIssues, parseMmlToNotes } from "../model/notation.ts";
import { SONG_PRESETS } from "../model/presets.ts";
import { loadSongFromFile } from "../model/project.ts";
import { MAX_TITLE_LENGTH, sanitizeText, stripUnsafeText } from "../model/songSchema.ts";
import { patternHasEvents } from "../model/triplets.ts";
import { keyScaleLabel, NOTE_NAMES, SCALES } from "../model/theory.ts";
import { CHIP_ENGINES, type ChipEngineId, type ScaleId } from "../model/types.ts";
import { deletePattern, resetPattern } from "./arranger.ts";
import { shortcutLabel } from "./shortcuts.ts";
import { focusChannelRegister, getActivePattern, setStatus, type AppState } from "./state.ts";
import { COLORS } from "./theme.ts";
import { canEditTripletSong } from "./tripletEditing.ts";

export function drawActiveDialog(frame: Frame, state: AppState): void {
  if (!state.dialog) return;

  switch (state.dialog) {
    case "songs":
      drawSongsDialog(frame, state);
      break;
    case "scale":
      drawScaleDialog(frame, state);
      break;
    case "chip":
      drawChipDialog(frame, state);
      break;
    case "mml":
      drawMmlDialog(frame, state);
      break;
    case "rename":
      drawRenameDialog(frame, state);
      break;
    case "help":
      drawHelpDialog(frame, state);
      break;
    case "unsaved":
      drawUnsavedDialog(frame, state);
      break;
    case "language":
      drawLanguageDialog(frame, state);
      break;
    case "patternEdit":
      drawPatternEditDialog(frame, state);
      break;
    case "mcpReview":
      drawMcpReviewDialog(frame, state);
      break;
  }
}

function drawMcpReviewDialog(frame: Frame, state: AppState): void {
  const review = state.mcpReview;
  if (!review) return;
  const m = state.messages.mcp;
  const committing = review.kind === "commit";
  const bars = review.bars ?? [];
  const selected = bars.find(entry => entry.bar === review.expandedBar);
  const details = [...review.lines];
  if (review.order) {
    const orderText = (entries: typeof review.order.before) => entries.map(entry => `P${entry.patternSlot}`).join(" ");
    details.push(`${m.orderBefore}: ${orderText(review.order.before)}`, `${m.orderAfter}: ${orderText(review.order.after)}`);
  }
  if (selected) {
    const before = selected.before ? `P${selected.before.patternSlot}` : "—";
    const after = selected.after ? `P${selected.after.patternSlot}` : "—";
    details.push(`${m.bar(selected.bar)}: ${before} → ${after}`);
    if (selected.beforeOccurrences.length > 1 || selected.afterOccurrences.length > 1) {
      details.push(m.patternUses(selected.beforeOccurrences.join(", ") || "—", selected.afterOccurrences.join(", ") || "—"));
    }
    for (const lane of selected.lanes) {
      for (const change of lane.triplets) details.push(`${lane.track}: ${labelTriplet(change.before)} → ${labelTriplet(change.after)}`);
      for (const change of lane.notes)
        details.push(`${lane.track}: ${labelNote(lane.track, change.before)} → ${labelNote(lane.track, change.after)}`);
    }
  }
  details.push(...review.warnings.map(line => `⚠ ${line}`));
  const width = Math.max(1, Math.min(88, frame.rect.columns - 2));
  const height = Math.max(1, Math.min(frame.rect.rows, bars.length ? 24 : 7 + details.length));
  const selectorRows = Math.min(bars.length, height >= 12 ? 4 : Math.max(0, height - 8));
  const aw = frame.cells.ambiguousWidth;
  Dialog.Root(frame, {
    id: "mcp-review", open: true,
    title: ` ${truncate(m.title, Math.max(0, width - 4), "…", aw)} `,
    keys: (key) => {
      if (!matchesShortcut(key, "ctrl+c")) return false;
      review.finish(false);
      return true;
    },
    onOpenChange: (open) => { if (!open) review.finish(false); },
  }, dlg => {
    Dialog.Content(dlg, center(frame.rect, width, height), content => {
      paint(frame, content.rect, { bg: COLORS.bgPanel });
      const [header, selector, body, buttons, footer] = split(inset(content.rect, [0, 1]), "rows", [1, selectorRows, -1, 2, 1]);
      const heading = committing ? m.review(review.scope) : m.undoPrompt;
      text(frame, header.x, header.y, truncate(heading, header.columns, "…", aw), { fg: COLORS.accentGold }, header);
      // Register the choices first so keyboard focus starts on Decline, not the scroll pane.
      Listbox.Root(frame, {
        id: "mcp-review-choice", defaultHighlighted: "cancel",
        items: [{ value: "cancel", label: m.cancel }, { value: "apply", label: committing ? m.apply : m.undo }],
        onValueChange: (choice) => review.finish(choice === "apply"),
      }, lb => Listbox.Content(lb, buttons));
      if (selector.rows > 0) {
        Listbox.Root(
          frame,
          {
            id: "mcp-review-bars",
            value: "",
            items: bars.map((bar) => {
              const triplets = bar.tripletCount ? ` · ${state.messages.status.tripletName} ×${bar.tripletCount}` : "";
              return {
                value: String(bar.bar),
                label: `${review.expandedBar === bar.bar ? "▾" : "▸"} ${m.barSummary(bar.bar, bar.noteCount)}${triplets}`,
              };
            }),
            onValueChange: (value) => {
              review.expandedBar = review.expandedBar === Number(value) ? null : Number(value);
            },
          },
          (lb) => Listbox.Content(lb, selector),
        );
      }
      if (body.rows > 0 && details.length) {
        const lines = details.flatMap(line => wrap(line, body.columns, aw));
        ScrollArea.Root(frame, { id: `mcp-review-detail-${review.expandedBar ?? "order"}`, lines }, (scroll) =>
          ScrollArea.Viewport(scroll, body),
        );
      }
      text(frame, footer.x, footer.y, truncate(m.hint, footer.columns, "…", aw), { fg: COLORS.textMuted }, footer);
    });
  });
}

function drawPatternEditDialog(frame: Frame, state: AppState): void {
  const pending = state.pendingPatternEdit;
  const pattern = pending && state.song.patterns[pending.index];
  if (!pending || !pattern) return;
  const { index, mode } = pending;
  const { patternActions, resetPattern: reset, deletePattern: deletion } = state.messages;
  const canReset = patternHasEvents(pattern);
  const canDelete = state.song.patterns.length > 1;
  const id = `P${index + 1}`;
  const heading = mode === "reset" ? reset.heading : mode === "delete" ? deletion.heading
    : canDelete ? patternActions.heading : patternActions.lastPattern;
  const title = mode === "reset" ? reset.title(id) : mode === "delete" ? deletion.title(id) : patternActions.title(id);
  const items = [{ value: "cancel", label: reset.cancel }];
  if (mode === "reset" || (mode === "choose" && canReset)) items.push({ value: "reset", label: reset.confirm });
  if (mode === "choose" && canDelete) items.push({ value: "delete", label: deletion.action });
  if (mode === "delete") items.push({ value: "delete", label: deletion.confirm });

  const modalW = Math.max(1, Math.min(64, frame.rect.columns - 4));
  const modalRect = center(frame.rect, modalW, 10);
  const ambiguousWidth = frame.cells.ambiguousWidth;
  const close = (): void => {
    state.pendingPatternEdit = null;
    state.dialog = null;
  };
  Dialog.Root(frame, {
    id: `pattern-${mode}-dialog`,
    open: true,
    title: ` ${truncate(title, Math.max(0, modalW - 4), "…", ambiguousWidth)} `,
    onOpenChange: (open) => { if (!open) close(); },
  }, (dlg) => {
    Dialog.Content(dlg, modalRect, (content) => {
      paint(frame, content.rect, { bg: COLORS.bgPanel });
      const [header, list, footer] = split(inset(content.rect, [0, 1]), "rows", [3, -1, 1]);
      wrap(heading, header.columns, ambiguousWidth).slice(0, header.rows).forEach((line, j) => {
        text(frame, header.x, header.y + j, line, { fg: COLORS.textMain, bg: COLORS.bgPanel }, header);
      });
      Listbox.Root(frame, {
        id: `pattern-${mode}-list`,
        items,
        defaultHighlighted: "cancel",
        onValueChange: (val) => {
          if (mode === "choose" && val === "delete" && canDelete) {
            state.pendingPatternEdit = { index, mode: "delete" };
            return;
          }
          close();
          if (val === "reset" && canReset) resetPattern(state, index);
          if (mode === "delete" && val === "delete" && canDelete) deletePattern(state, index);
        },
      }, (lb) => Listbox.Content(lb, list));
      text(frame, footer.x, footer.y, truncate(reset.hint, footer.columns, "…", ambiguousWidth),
        { fg: COLORS.textMuted, bg: COLORS.bgPanel }, footer);
    });
  });
}

function drawLanguageDialog(frame: Frame, state: AppState): void {
  const m = state.messages.language;
  const items = [
    { value: "en", label: "English" },
    { value: "ko", label: "한국어" },
  ].map(({ value, label }) => ({
    value,
    label: `${value === state.locale ? "●" : "○"} ${label}`,
  }));
  const modalW = Math.max(1, Math.min(48, frame.rect.columns - 4));
  const modalH = Math.max(1, Math.min(7, frame.rect.rows));
  const modalRect = center(frame.rect, modalW, modalH);
  const ambiguousWidth = frame.cells.ambiguousWidth;

  Dialog.Root(
    frame,
    {
      id: "language-dialog",
      open: true,
      title: ` ${m.title} `,
      onOpenChange: (open) => {
        if (!open) state.dialog = null;
      },
    },
    (dlg) => {
      Dialog.Content(dlg, modalRect, (content) => {
        paint(frame, content.rect, { bg: COLORS.bgPanel });
        const inner = inset(content.rect, [0, 1]);
        const [list, , footer] = split(inner, "rows", [2, -1, 1]);
        Listbox.Root(
          frame,
          {
            id: `language-list-${state.locale}`,
            items,
            defaultHighlighted: state.locale,
            onValueChange: (choice) => {
              if (!isLocale(choice)) return;
              state.dialog = null;
              state.selectLocale?.(choice);
            },
          },
          (lb) => Listbox.Content(lb, list),
        );
        text(
          frame,
          footer.x,
          footer.y,
          truncate(m.hint, footer.columns, "…", ambiguousWidth),
          { fg: COLORS.textMuted, bg: COLORS.bgPanel },
          footer,
        );
      });
    },
  );
}

function drawUnsavedDialog(frame: Frame, state: AppState): void {
  const pending = state.pendingAction;
  if (!pending) {
    state.dialog = null;
    return;
  }
  const m = state.messages.unsaved;
  const action = m[pending.kind];
  const items = [
    { value: "save", label: action.save },
    { value: "discard", label: action.discard },
    { value: "cancel", label: m.cancel },
  ];
  const ambiguousWidth = frame.cells.ambiguousWidth;
  const modalW = Math.max(1, Math.min(64, frame.rect.columns - 4));
  const modalRect = center(frame.rect, modalW, items.length + 7);
  const close = (): void => {
    state.pendingAction = null;
    state.dialog = null;
  };

  Dialog.Root(
    frame,
    {
      id: "unsaved-dialog",
      open: true,
      title: ` ${truncate(m.title, Math.max(0, modalW - 4), "…", ambiguousWidth)} `,
      onOpenChange: (open) => {
        if (!open) close();
      },
    },
    (dlg) => {
      Dialog.Content(dlg, modalRect, (content) => {
        paint(frame, content.rect, { bg: COLORS.bgPanel });
        const inner = inset(content.rect, [0, 1]);
        const [header, listRect, footer] = split(inner, "rows", [1, -1, 2]);

        text(
          frame,
          header.x,
          header.y,
          truncate(m.heading(state.song.title), header.columns, "…", ambiguousWidth),
          { fg: COLORS.accentGold, bg: COLORS.bgPanel, bold: true },
          header,
        );

        Listbox.Root(
          frame,
          {
            id: "unsaved-listbox",
            items,
            value: "save",
            onValueChange: (val) => {
              close();
              if (val === "save") {
                if (state.saveSong?.()) pending.run();
              } else if (val === "discard") {
                pending.run();
              }
            },
          },
          (lb) => {
            Listbox.Content(lb, listRect);
          },
        );

        for (const [i, hint] of [m.hint, m.recoveryHint].entries()) {
          text(
            frame,
            footer.x,
            footer.y + i,
            truncate(hint, footer.columns, "…", ambiguousWidth),
            { fg: COLORS.textMuted, bg: COLORS.bgPanel },
            footer,
          );
        }
      });
    },
  );
}

function drawChipDialog(frame: Frame, state: AppState): void {
  const m = state.messages.chipPicker;
  const items = CHIP_ENGINES.map((c) => ({
    value: c.id,
    label: `${c.name} · ${c.vibe}`,
  }));

  const modalW = Math.max(1, Math.min(88, frame.rect.columns - 4));
  const modalH = Math.min(items.length + 4, frame.rect.rows);
  const modalRect = center(frame.rect, modalW, modalH);
  const ambiguousWidth = frame.cells.ambiguousWidth;

  Dialog.Root(
    frame,
    {
      id: "chip-dialog",
      open: true,
      title: ` ${truncate(m.title, Math.max(0, modalW - 4), "…", ambiguousWidth)} `,
      onOpenChange: (open) => {
        if (!open) state.dialog = null;
      },
    },
    (dlg) => {
      Dialog.Content(dlg, modalRect, (content) => {
        paint(frame, content.rect, { bg: COLORS.bgPanel });
        const inner = inset(content.rect, [0, 1]);
        const [header, listRect, footer] = split(inner, "rows", [1, -1, 1]);

        text(
          frame,
          header.x,
          header.y,
          truncate(m.heading, header.columns, "…", ambiguousWidth),
          { fg: COLORS.textDim, bg: COLORS.bgPanel },
          header,
        );

        Listbox.Root(
          frame,
          {
            id: "chip-listbox",
            items,
            value: state.song.chip,
            defaultHighlighted: state.song.chip,
            onValueChange: (val) => {
              state.selectChip?.(val as ChipEngineId);
              state.dialog = null;
            },
          },
          (lb) => {
            Listbox.Content(lb, listRect);
          },
        );

        text(
          frame,
          footer.x,
          footer.y,
          truncate(m.hint, footer.columns, "…", ambiguousWidth),
          { fg: COLORS.textMuted, bg: COLORS.bgPanel },
          footer,
        );
      });
    },
  );
}

function drawMmlDialog(frame: Frame, state: AppState): void {
  const modalW = Math.min(76, Math.max(44, frame.rect.columns - 6));
  const modalRect = center(frame.rect, modalW, 9);
  const isDrum = state.activeChannel === 3;

  Dialog.Root(
    frame,
    {
      id: "mml-dialog",
      open: true,
      title: isDrum ? " ✎ DRUM MML SCORE ENTRY " : " ✎ MML SHEET-MUSIC ENTRY ",
      onOpenChange: (open) => {
        if (!open) state.dialog = null;
      },
    },
    (dlg) => {
      Dialog.Content(dlg, modalRect, (content) => {
        paint(frame, content.rect, { bg: COLORS.bgPanel });
        const inner = inset(content.rect, [1, 1]);
        const [descRow, syntaxRow, inputRow, spacer, hintRow] = split(inner, "rows", [1, 1, 1, 1, 1]);
        void spacer;

        text(
          frame,
          descRow.x,
          descRow.y,
          isDrum
            ? "Type 16 drum steps separated by spaces (k s h o c t l x, '+' stacks, '.' rest):"
            : "Type MML notation for current bar (replaces active channel in this pattern):",
          { fg: COLORS.textMain, bg: COLORS.bgPanel },
          descRow,
        );

        text(
          frame,
          syntaxRow.x,
          syntaxRow.y,
          isDrum
            ? "Example: k+h . h . s+h . h . k+h . h . s+h . o ."
            : "Syntax: o5 l8 c d e f g a b · +/- sharp/flat · r rest · 1/2/4/8/16 · . dot · >/< oct",
          { fg: COLORS.textDim, bg: COLORS.bgPanel },
          syntaxRow,
        );

        paint(frame, inputRow, { bg: COLORS.bgDeep });
        Input.Root(
          frame,
          {
            id: "mml-input",
            value: state.mmlDraft,
            placeholder: isDrum ? "k+h . h . s+h . h ." : "o5 l8 c d e g c4. b16 a g",
            onValueChange: (val) => {
              state.mmlDraft = val;
            },
            onSubmit: (val) => {
              if (val.trim() === state.mmlOriginal.trim()) {
                setStatus(state, state.messages.status.mmlUnchanged, "info");
                state.dialog = null;
                return;
              }
              if (/[{}]/.test(val)) {
                setStatus(state, state.messages.status.tripletMml, "warn");
                state.dialog = null;
                return;
              }
              const pattern = getActivePattern(state);
              const defaultOct = state.activeChannel === 2 ? 3 : 5;
              const issues: MmlIssues = { ignored: new Set(), overflow: false };
              const notes = parseMmlToNotes(val, state.activeChannel, pattern.steps, defaultOct, issues);
              const previousVelocity = new Map(
                pattern.notes[state.activeChannel].map((n) => [`${n.step}:${n.pitch}`, n.velocity]),
              );
              for (const n of notes) {
                n.velocity = previousVelocity.get(`${n.step}:${n.pitch}`) ?? n.velocity;
              }
              if (!canEditTripletSong(state, draft => { draft.patterns[state.activePattern].notes[state.activeChannel] = notes; })) {
                state.dialog = null;
                return;
              }
              state.undo.push(state.song);
              pattern.notes[state.activeChannel] = notes;
              focusChannelRegister(state);
              if (notes[0]) {
                state.synth.triggerPreview(state.activeChannel, notes[0].pitch, notes[0].length);
              }
              const status = state.messages.status;
              const channelName = state.song.channels[state.activeChannel].name;
              // Report what the parser left out instead of dropping a typo or the end of a long line silently.
              const ignored = issues.ignored.size ? status.mmlIgnored([...issues.ignored].slice(0, 8).join(" ")) : "";
              const notice = ignored + (issues.overflow ? status.mmlOverflow : "");
              setStatus(state, status.mmlApplied(notes.length, pattern.id, channelName) + notice, notice ? "warn" : "ok");
              state.dialog = null;
            },
          },
          (inp) => {
            Input.Field(inp, inputRow);
          },
        );

        text(frame, hintRow.x, hintRow.y, "Enter Apply Score to Bar   Esc Cancel", {
          fg: COLORS.accentCyan,
          bg: COLORS.bgPanel,
        });
      });
    },
  );
}

function drawSongsDialog(frame: Frame, state: AppState): void {
  const m = state.messages.songPicker;
  const presets = SONG_PRESETS.map(preset => ({ value: `preset:${preset.id}`, label: `★ ${preset.label}` }));
  const files = state.savedSongFiles.map((filePath, index) => ({
    value: `file:${index}`, label: m.savedFile(stripUnsafeText(path.basename(filePath))),
  }));
  const items = [{ value: "presets", label: m.presets, children: presets }];
  if (files.length) items.push({ value: "saved", label: m.saved, children: files });

  const width = Math.max(1, Math.min(72, frame.rect.columns - 4));
  const height = Math.min(presets.length + files.length + items.length + 3, Math.max(1, frame.rect.rows - 4));
  const aw = frame.cells.ambiguousWidth;
  Dialog.Root(frame, {
    id: "songs-dialog", open: true, title: ` ${truncate(m.title, Math.max(0, width - 4), "…", aw)} `,
    onOpenChange: (open) => { if (!open) state.dialog = null; },
  }, dlg => {
    Dialog.Content(dlg, center(frame.rect, width, height), content => {
      paint(frame, content.rect, { bg: COLORS.bgPanel });
      const [list, footer] = split(inset(content.rect, [0, 1]), "rows", [-1, 1]);
      let toggleBranch: ((value: string, key: Key | null) => boolean) | undefined;
      Tree.Root(frame, {
        id: "songs-tree", items, value: "", defaultExpanded: items.map(item => item.value),
        defaultHighlighted: presets[0]?.value,
        onValueChange: (value, details) => {
          if (items.some(item => item.value === value)) {
            toggleBranch?.(value, details.key);
            return;
          }
          const preset = SONG_PRESETS[presets.findIndex(item => item.value === value)];
          const filePath = state.savedSongFiles[files.findIndex(item => item.value === value)];
          if (!preset && filePath === undefined) return;
          state.dialog = null;
          try {
            if (preset) {
              state.openSong?.(preset.create(), null);
            } else {
              const { song, revision } = loadSongFromFile(filePath, { withRevision: true });
              state.openSong?.(song, revision);
            }
          } catch (err) {
            setStatus(state, m.loadError(stripUnsafeText(err instanceof Error ? err.message : String(err))), "warn");
          }
        },
      }, tree => {
        toggleBranch = tree.api.toggle;
        Tree.Content(tree, list);
      });
      text(frame, footer.x, footer.y, truncate(m.hint, footer.columns, "…", aw),
        { fg: COLORS.textMuted, bg: COLORS.bgPanel }, footer);
    });
  });
}

function drawScaleDialog(frame: Frame, state: AppState): void {
  const rootItems = NOTE_NAMES.map((n, idx) => ({
    value: String(idx),
    label: `${n.padEnd(2)}  Root Note`,
  }));
  const scaleItems = SCALES.map((s) => ({
    value: s.id,
    label: `${s.name.padEnd(16)} — ${s.vibe}`,
  }));

  const modalW = Math.min(68, Math.max(44, frame.rect.columns - 6));
  const modalH = Math.min(16, Math.max(12, frame.rect.rows - 4));
  const modalRect = center(frame.rect, modalW, modalH);

  Dialog.Root(
    frame,
    {
      id: "scale-dialog",
      open: true,
      title: ` KEY SIGNATURE & SCALE (${keyScaleLabel(state.song.rootNote, state.song.scale)}) `,
      onOpenChange: (open) => {
        if (!open) state.dialog = null;
      },
    },
    (dlg) => {
      Dialog.Content(dlg, modalRect, (content) => {
        paint(frame, content.rect, { bg: COLORS.bgPanel });
        const inner = inset(content.rect, [0, 1]);
        const [body, footer] = split(inner, "rows", [-1, 1]);
        const [leftCol, rightCol] = split(body, "columns", [16, -1], 2);

        const [leftHead, leftList] = split(leftCol, "rows", [1, -1]);
        const [rightHead, rightList] = split(rightCol, "rows", [1, -1]);

        text(frame, leftHead.x, leftHead.y, "ROOT (Tab)", {
          fg: COLORS.accentGold,
          bg: COLORS.bgPanel,
          bold: true,
        });
        text(frame, rightHead.x, rightHead.y, "SCALE (Tab)", {
          fg: COLORS.accentCyan,
          bg: COLORS.bgPanel,
          bold: true,
        });

        Listbox.Root(
          frame,
          {
            id: "root-listbox",
            items: rootItems,
            value: String(state.song.rootNote),
            activation: "automatic",
            onValueChange: (val) => {
              const next = parseInt(val, 10);
              if (!Number.isNaN(next)) {
                state.song.rootNote = next;
                focusChannelRegister(state);
                setStatus(state, state.messages.status.keyChanged(keyScaleLabel(state.song.rootNote, state.song.scale)), "ok");
              }
            },
          },
          (lb) => {
            Listbox.Content(lb, leftList);
          },
        );

        Listbox.Root(
          frame,
          {
            id: "scale-listbox",
            items: scaleItems,
            value: state.song.scale,
            onValueChange: (val) => {
              state.song.scale = val as ScaleId;
              focusChannelRegister(state);
              setStatus(state, state.messages.status.scaleChanged(keyScaleLabel(state.song.rootNote, state.song.scale)), "ok");
              state.dialog = null;
            },
          },
          (lb) => {
            Listbox.Content(lb, rightList);
          },
        );

        text(
          frame,
          footer.x,
          footer.y,
          "Key signature auto-applies ♯/♭ when typing C-B in PEN Mode!  Tab Switch · Enter Apply · Esc",
          { fg: COLORS.textMuted, bg: COLORS.bgPanel },
          footer,
        );
      });
    },
  );
}

function drawRenameDialog(frame: Frame, state: AppState): void {
  const modalW = Math.min(54, Math.max(36, frame.rect.columns - 8));
  const modalRect = center(frame.rect, modalW, 7);

  Dialog.Root(
    frame,
    {
      id: "rename-dialog",
      open: true,
      title: " RENAME SONG ",
      onOpenChange: (open) => {
        if (!open) state.dialog = null;
      },
    },
    (dlg) => {
      Dialog.Content(dlg, modalRect, (content) => {
        paint(frame, content.rect, { bg: COLORS.bgPanel });
        const inner = inset(content.rect, [1, 1]);
        const [labelRow, inputRow, hintRow] = split(inner, "rows", [1, 1, 1]);

        text(frame, labelRow.x, labelRow.y, "Song title:", {
          fg: COLORS.textDim,
          bg: COLORS.bgPanel,
        });

        paint(frame, inputRow, { bg: COLORS.bgDeep });
        Input.Root(
          frame,
          {
            id: "rename-input",
            value: state.renameDraft,
            placeholder: "Enter a chiptune title...",
            onValueChange: (val) => {
              state.renameDraft = val;
            },
            onSubmit: (val) => {
              const trimmed = sanitizeText(val, "", MAX_TITLE_LENGTH);
              if (trimmed && trimmed !== state.song.title) {
                state.undo.push(state.song);
                state.song.title = trimmed;
                setStatus(state, state.messages.status.renamed(trimmed), "ok");
              }
              state.dialog = null;
            },
          },
          (inp) => {
            Input.Field(inp, inputRow);
          },
        );

        text(frame, hintRow.x, hintRow.y, "Enter Save   Esc Cancel", {
          fg: COLORS.textMuted,
          bg: COLORS.bgPanel,
        });
      });
    },
  );
}

function drawHelpDialog(frame: Frame, state: AppState): void {
  const m = state.messages.help;
  const modalW = Math.max(1, Math.min(112, frame.rect.columns - 4));
  const modalH = Math.max(1, Math.min(24, frame.rect.rows - 2));
  const modalRect = center(frame.rect, modalW, modalH);
  const ambiguousWidth = frame.cells.ambiguousWidth;

  // Keep the shortcuts themselves shared between both languages.
  const composing = [
    ["B", m.pitchRhythm],
    [shortcutLabel("repitch"), m.repitch],
    ["1 2 3 4 5 6 7", m.degrees],
    ["⇧/⌥+1..7", m.accidentals],
    ["f / d / s / a / q", m.durations],
    ["⇧/⌥+fdsa", m.dotted],
    ["f/d/s/a/q", m.stamp],
    ["{ → q/a/s/d/f", state.messages.status.tripletHelp],
    ["↑/w ↓/x =/e", m.direction],
    ["⇧+↑↓ / W X", m.reviseDirection],
    ["0 / T", m.restTie],
    ["Z / C", m.octave],
    ["Backspace", m.erase],
  ];
  const compact = (...commands: Parameters<typeof shortcutLabel>[0][]) =>
    commands.map(command => shortcutLabel(command).replace("Ctrl+", "^")).join(" / ");
  const controls = [
    ["Space", m.playback],
    ["F5", m.language],
    [shortcutLabel("pitchMode"), m.pitchMode],
    ["V", m.grid],
    ["Tab / F1..F4", m.channel],
    [`I / ${shortcutLabel("chip")}`, m.chip],
    [`G / ${shortcutLabel("patch")}`, m.patch],
    ["M / Shift+M", m.muteSolo],
    ["Option+↑/↓", m.transpose],
    ["K / L", m.scale],
    ["[ / ] / P", m.pattern],
    [shortcutLabel("newPattern"), m.newPattern],
    [`${shortcutLabel("duplicatePattern")} / [←+]`, m.duplicatePreviousPattern],
    ["[↺]", m.resetPattern],
    [m.patternActionsKey, m.patternActions],
    [m.selectScoreNoteKey, m.selectScoreNote],
    [m.dragKey, m.dragNote],
    [`${shortcutLabel("orderNavigation")} / ${shortcutLabel("orderNavigation", 1)}`, m.orderNavigation],
    [compact("open", "mml", "riff"), m.openEditRiff],
    [compact("save", "wav", "quit"), m.saveExportQuit],
    [shortcutLabel("midi"), m.exportMidi],
  ];
  const formatSection = (title: string, shortcuts: string[][], columns: number): string[] => {
    const heading = wrap(`── ${title} ──`, columns, ambiguousWidth);
    const keyWidth = Math.max(...shortcuts.map(([key]) => widthOf(key, ambiguousWidth))) + 2;
    if (columns - keyWidth < 8) {
      return [...heading, ...shortcuts.flatMap(([key, desc]) => wrap(`${key}: ${desc}`, columns, ambiguousWidth))];
    }
    return [
      ...heading,
      ...shortcuts.flatMap(([key, desc]) => {
        const keyPart = key + " ".repeat(keyWidth - widthOf(key, ambiguousWidth));
        return wrap(desc, columns - keyWidth, ambiguousWidth)
          .map((line, i) => (i === 0 ? keyPart : " ".repeat(keyWidth)) + line);
      }),
    ];
  };

  Dialog.Root(
    frame,
    {
      id: "help-dialog",
      open: true,
      title: ` ${truncate(m.title, Math.max(0, modalW - 4), "…", ambiguousWidth)} `,
      onOpenChange: (open) => {
        if (!open) state.dialog = null;
      },
    },
    (dlg) => {
      Dialog.Content(dlg, modalRect, (content) => {
        paint(frame, content.rect, { bg: COLORS.bgPanel });
        const inner = inset(content.rect, [1, 2]);
        if (inner.columns < 3 || inner.rows < 2) return;
        const [body, footer] = split(inner, "rows", [-1, 1]);
        const columns = body.columns - 1; // Leave room for a scrollbar.
        let lines: string[];
        if (columns < 88) {
          lines = [...formatSection(m.composing, composing, columns), "", ...formatSection(m.controls, controls, columns)];
        } else {
          const leftWidth = Math.floor((columns - 2) / 2);
          const left = formatSection(m.composing, composing, leftWidth);
          const right = formatSection(m.controls, controls, columns - leftWidth - 2);
          lines = Array.from({ length: Math.max(left.length, right.length) }, (_, i) => {
            const line = left[i] ?? "";
            return line + " ".repeat(leftWidth + 2 - widthOf(line, ambiguousWidth)) + (right[i] ?? "");
          });
        }
        lines.push("", ...wrap(m.example, columns, ambiguousWidth));
        ScrollArea.Root(frame, { id: "help-scroll", lines }, (scroll) => {
          ScrollArea.Viewport(scroll, body);
        });
        text(frame, footer.x, footer.y, truncate(m.hint, footer.columns, "…", ambiguousWidth),
          { fg: COLORS.accentGreen, bg: COLORS.bgPanel, bold: true }, footer);
      });
    },
  );
}
