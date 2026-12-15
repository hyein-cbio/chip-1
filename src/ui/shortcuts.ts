import { createKeymap, type Key } from "tui";

// Commands available in every editor mode. The mode-specific music keys stay in the editor.
const BINDINGS = {
  repitch: ["ctrl+u"],
  save: ["ctrl+s"],
  undo: ["ctrl+z"],
  redo: ["ctrl+y"],
  chip: ["ctrl+i"],
  mml: ["ctrl+m"],
  riff: ["ctrl+r"],
  open: ["ctrl+o"],
  scale: ["ctrl+k"],
  rename: ["ctrl+n"],
  wav: ["ctrl+e"],
  score: ["ctrl+f"],
  midi: ["f6"],
  pitchMode: ["f7"],
  patch: ["ctrl+w"],
  duty: ["ctrl+d"],
  ghosts: ["ctrl+g"],
  scaleLock: ["ctrl+l"],
  playMode: ["ctrl+p"],
  addOrder: ["ctrl+a"],
  newPattern: ["ctrl+t"],
  duplicatePattern: ["ctrl+b"],
  orderNavigation: ["ctrl+left", "ctrl+right"],
  quit: ["ctrl+c", "ctrl+q", "ctrl+x"],
} as const;

type EditorCommand = keyof typeof BINDINGS;
const keymap = createKeymap(Object.entries(BINDINGS).map(([action, keys]) => ({ action, keys })));

export function createEditorShortcuts(handlers: Record<EditorCommand, (key: Key) => void>): (key: Key) => boolean {
  return (key) => {
    const action = keymap.handle(key) as EditorCommand | null;
    if (action === null) return false;
    handlers[action](key);
    return true;
  };
}

export function shortcutLabel(command: EditorCommand, index = 0): string {
  const key = BINDINGS[command][index];
  if (!key.startsWith("ctrl+")) return key.toUpperCase();
  const part = key.slice("ctrl+".length);
  return `Ctrl+${part === "left" ? "←" : part === "right" ? "→" : part.toUpperCase()}`;
}
