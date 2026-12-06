import path from "node:path";
import { center, Dialog, type Frame, Input, inset, Listbox, paint, split, text } from "tui";
import { parseMmlToNotes } from "../model/notation.ts";
import { SONG_PRESETS } from "../model/presets.ts";
import { loadSongFromFile } from "../model/project.ts";
import { MAX_TITLE_LENGTH, sanitizeText } from "../model/songSchema.ts";
import { keyScaleLabel, NOTE_NAMES, SCALES } from "../model/theory.ts";
import { CHIP_ENGINES, type ChipEngineId, type ScaleId, type Song } from "../model/types.ts";
import { focusChannelRegister, getActivePattern, setStatus, type AppState } from "./state.ts";
import { COLORS } from "./theme.ts";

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
  }
}

function drawUnsavedDialog(frame: Frame, state: AppState): void {
  const pending = state.pendingAction;
  if (!pending) {
    state.dialog = null;
    return;
  }
  const verb = pending.label === "quit" ? "종료" : "열기";
  const items = [
    { value: "save", label: `저장하고 ${verb} (Save)` },
    { value: "discard", label: `저장하지 않고 ${verb} (Discard)` },
    { value: "cancel", label: "취소 (Cancel)" },
  ];
  const modalW = Math.min(64, Math.max(44, frame.rect.columns - 8));
  const modalRect = center(frame.rect, modalW, items.length + 6);
  const close = (): void => {
    state.pendingAction = null;
    state.dialog = null;
  };

  Dialog.Root(
    frame,
    {
      id: "unsaved-dialog",
      open: true,
      title: " UNSAVED CHANGES ",
      onOpenChange: (open) => {
        if (!open) close();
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
          `"${state.song.title}"에 저장하지 않은 변경 사항이 있습니다.`,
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

        text(
          frame,
          footer.x,
          footer.y,
          "Enter 확인 · Esc 취소 · Ctrl+C 강제 종료(복구본 저장)",
          { fg: COLORS.textMuted, bg: COLORS.bgPanel },
          footer,
        );
      });
    },
  );
}

function drawChipDialog(frame: Frame, state: AppState): void {
  const items = CHIP_ENGINES.map((c) => ({
    value: c.id,
    label: `${c.name.padEnd(23)} · ${c.vibe}`,
  }));

  const modalW = Math.min(82, Math.max(52, frame.rect.columns - 4));
  const modalH = Math.min(items.length + 7, Math.max(12, frame.rect.rows - 4));
  const modalRect = center(frame.rect, modalW, modalH);

  Dialog.Root(
    frame,
    {
      id: "chip-dialog",
      open: true,
      title: " ◆ HARDWARE SOUND CHIP EMULATOR (tetorica-fm2612 WASM) ",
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
          "Switch real emulated 8-bit/16-bit silicon live while composing or playing:",
          { fg: COLORS.textDim, bg: COLORS.bgPanel },
          header,
        );

        Listbox.Root(
          frame,
          {
            id: "chip-listbox",
            items,
            value: state.song.chip,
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
          "↑/↓ Select Chip   Enter Hot-Swap Silicon   Esc Cancel",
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
                setStatus(state, "MML unchanged — bar left as is", "info");
                state.dialog = null;
                return;
              }
              const pattern = getActivePattern(state);
              const defaultOct = state.activeChannel === 2 ? 3 : 5;
              const notes = parseMmlToNotes(val, state.activeChannel, pattern.steps, defaultOct);
              const previousVelocity = new Map(
                pattern.notes[state.activeChannel].map((n) => [`${n.step}:${n.pitch}`, n.velocity]),
              );
              for (const n of notes) {
                n.velocity = previousVelocity.get(`${n.step}:${n.pitch}`) ?? n.velocity;
              }
              state.undo.push(state.song);
              pattern.notes[state.activeChannel] = notes;
              focusChannelRegister(state);
              if (notes[0]) {
                state.synth.triggerPreview(state.activeChannel, notes[0].pitch, notes[0].length);
              }
              setStatus(
                state,
                `Applied MML score (${notes.length} notes) to ${pattern.id} ${state.song.channels[state.activeChannel].name}`,
                "ok",
              );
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
  const savedFiles = state.savedSongFiles;
  const items = [
    ...SONG_PRESETS.map((p) => ({
      value: `preset:${p.id}`,
      label: `★ ${p.label}`,
    })),
    ...savedFiles.map((filePath) => ({
      value: `file:${filePath}`,
      label: `♪ Saved: ${path.basename(filePath)}`,
    })),
  ];

  const modalW = Math.min(72, Math.max(44, frame.rect.columns - 6));
  const modalH = Math.min(items.length + 7, Math.max(12, frame.rect.rows - 4));
  const modalRect = center(frame.rect, modalW, modalH);

  Dialog.Root(
    frame,
    {
      id: "songs-dialog",
      open: true,
      title: " OPEN SONG / MULTI-CHIP PRESETS ",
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
          "Each preset showcases a real emulated sound chip (NES, Game Boy, YM2612, YM2413, C64 SID):",
          { fg: COLORS.textDim, bg: COLORS.bgPanel },
          header,
        );

        Listbox.Root(
          frame,
          {
            id: "songs-listbox",
            items,
            onValueChange: (val) => {
              state.dialog = null;
              try {
                let nextSong: Song | null = null;
                let filePath: string | null = null;
                if (val.startsWith("preset:")) {
                  const id = val.slice("preset:".length);
                  const preset = SONG_PRESETS.find((p) => p.id === id);
                  if (preset) nextSong = preset.create();
                } else if (val.startsWith("file:")) {
                  filePath = val.slice("file:".length);
                  nextSong = loadSongFromFile(filePath);
                }
                if (nextSong) {
                  state.openSong?.(nextSong, filePath);
                }
              } catch (err) {
                setStatus(
                  state,
                  `Load error: ${err instanceof Error ? err.message : String(err)}`,
                  "warn",
                );
              }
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
          "↑/↓ Navigate   Enter Load Song & Sound Chip   Esc Cancel",
          { fg: COLORS.textMuted, bg: COLORS.bgPanel },
          footer,
        );
      });
    },
  );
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
                setStatus(
                  state,
                  `Key signature → ${keyScaleLabel(state.song.rootNote, state.song.scale)}`,
                  "ok",
                );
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
              setStatus(
                state,
                `Scale set to ${keyScaleLabel(state.song.rootNote, state.song.scale)}`,
                "ok",
              );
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
              if (trimmed) {
                state.undo.push(state.song);
                state.song.title = trimmed;
                setStatus(state, `Renamed song to "${trimmed}"`, "ok");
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
  const modalW = Math.min(84, Math.max(56, frame.rect.columns - 4));
  const modalH = Math.min(24, Math.max(18, frame.rect.rows - 2));
  const modalRect = center(frame.rect, modalW, modalH);

  const leftShortcuts: [string, string][] = [
    ["── 음정 모드(✎) ↔ 박자 모드(♫) ──", ""],
    ["B", "음정 모드 ↔ 박자 모드 전환 (2-Pass 작곡!)"],
    ["1 2 3 4 5 6 7", "음정 모드: 상대음 입력 (도~시, 마디 자동 넘김)"],
    ["Shift/Option+1..7", "♯ 올림음 / ♭ 내림음 (예: ⇧4=파♯, ⌥6=라♭)"],
    ["f / d / s / a / q", "박자: 4박 / 2박 / 1박 / ½박 / ¼박"],
    ["Shift/Option+fdsa", "점음표 (×1.5: A=¾ S=1.5 D=3 F=6) · '.'토글"],
    ["박자 모드 + fdsaq", "선택된 음 길이 변경 → 뒷음 자동 밀림·다음음 이동!"],
    ["↑/w  ↓/x  =/e", "다음 음 관계: ↗올라감 / ↘내려감 / ＝같음"],
    ["Shift+↑↓ / W X", "방금 쓴 음의 관계 사후 변경 (5→3 → ↗E6!)"],
    ["0  /  T", "쉼표 (박자모드에서도 길이 지정 가능!) · 붙임줄"],
    ["Z  /  C", "첫 음 기준 옥타브 내림 / 올림"],
    ["Backspace", "지우고 되감기 (박자모드에선 이전 음으로)"],
  ];

  const rightShortcuts: [string, string][] = [
    ["── CHIPS & DAW CONTROLS ──", ""],
    ["Space", "Play / Pause"],
    ["V", "PEN(상대음 필기) ↔ GRID(피아노 롤) 전환"],
    ["Tab / F1..F4", "채널 전환 (Lead/Harm/Bass/Drums)"],
    ["I  /  Ctrl+I", "하드웨어 사운드 칩 변경 (NES/GB/FM/SID)"],
    ["G  /  Ctrl+W", "음색 패치 변경 · Ctrl+D 펄스 듀티"],
    ["M  /  Shift+M", "채널 Mute / Solo"],
    ["Option + ↑ / ↓", "조성 실시간 반음 전조 (상단 [-][+] 클릭)"],
    ["K  /  L", "조성·스케일 다이얼로그 · 스케일 락"],
    ["[  /  ]  /  P", "이전/다음 패턴 · PAT/SONG 모드 전환"],
    ["O / Ctrl+M / ^R", "프리셋 열기 · MML 편집 · 스마트 리프"],
    ["Ctrl+S / ^E / ^C", "JSON 저장 · WAV 내보내기 · 종료 ([×]클릭)"],
  ];

  Dialog.Root(
    frame,
    {
      id: "help-dialog",
      open: true,
      title: " ◆ CHIP-1 HANDWRITTEN SCORE & MULTI-CHIP GUIDE ",
      onOpenChange: (open) => {
        if (!open) state.dialog = null;
      },
    },
    (dlg) => {
      Dialog.Content(dlg, modalRect, (content) => {
        paint(frame, content.rect, { bg: COLORS.bgPanel });
        const inner = inset(content.rect, [1, 2]);
        const [cols, footer] = split(inner, "rows", [-1, 1]);
        const [left, right] = split(cols, "columns", [-1, -1], 2);

        for (let i = 0; i < leftShortcuts.length && i < left.rows; i++) {
          const [k, desc] = leftShortcuts[i];
          if (!desc) {
            text(frame, left.x, left.y + i, k, {
              fg: COLORS.accentCyan,
              bg: COLORS.bgPanel,
              bold: true,
            });
          } else {
            text(frame, left.x, left.y + i, k.padEnd(16), {
              fg: COLORS.accentCyan,
              bg: COLORS.bgPanel,
              bold: true,
            });
            text(frame, left.x + 16, left.y + i, desc, {
              fg: COLORS.textMain,
              bg: COLORS.bgPanel,
            }, left);
          }
        }

        for (let i = 0; i < rightShortcuts.length && i < right.rows; i++) {
          const [k, desc] = rightShortcuts[i];
          if (!desc) {
            text(frame, right.x, right.y + i, k, {
              fg: COLORS.accentGold,
              bg: COLORS.bgPanel,
              bold: true,
            });
          } else {
            text(frame, right.x, right.y + i, k.padEnd(16), {
              fg: COLORS.accentGold,
              bg: COLORS.bgPanel,
              bold: true,
            });
            text(frame, right.x + 16, right.y + i, desc, {
              fg: COLORS.textMain,
              bg: COLORS.bgPanel,
            }, right);
          }
        }

        text(
          frame,
          footer.x,
          footer.y,
          "2-Pass 예시: 17654321 치고 → B(박자모드) → s A q S a s s d → Space!  Esc 닫기",
          { fg: COLORS.accentGreen, bg: COLORS.bgPanel, bold: true },
          footer,
        );
      });
    },
  );
}
