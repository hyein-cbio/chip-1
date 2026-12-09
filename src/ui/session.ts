import { type AppOptions, runApp } from "tui";
import { getMessages } from "../i18n/index.ts";
import { stripUnsafeText } from "../model/songSchema.ts";
import type { Chip1Controller } from "./app.ts";

export type EditorApp = ReturnType<typeof runApp>;

export interface EditorSessionOptions {
  mcpSession?: string;
  appOptions?: Partial<AppOptions>;
  /** Called once the app runs, for hosts that forward quit requests to it. */
  started?: (app: EditorApp) => void;
  /** Whether a clean end with this exit code still keeps a recovery copy of unsaved edits. */
  shouldRecover?: (code: number) => boolean;
}

export function writeRecoveryCopy(controller: Chip1Controller): void {
  const messages = getMessages(controller.state.locale).cli;
  try {
    const recovered = controller.saveRecovery();
    if (recovered) console.error(stripUnsafeText(messages.recovered(recovered)));
  } catch (err) {
    console.error(stripUnsafeText(messages.recoveryFailed(err instanceof Error ? err.message : String(err))));
  }
}

/**
 * Runs the editor until it stops and returns its exit code. On a signal or a crash, tui ends the
 * process itself instead of settling `done()`, so recovery and cleanup run from those hooks too.
 */
export async function runEditorSession(controller: Chip1Controller, options: EditorSessionOptions = {}): Promise<number> {
  const { mcpSession, appOptions, started, shouldRecover = (code) => code !== 0 } = options;
  let closeMcp: (() => void) | undefined;
  let finished = false;
  const finish = (recover: boolean): void => {
    if (finished) return;
    finished = true;
    try {
      if (recover) writeRecoveryCopy(controller);
    } finally {
      try {
        // Closing the server also removes its socket file.
        closeMcp?.();
      } finally {
        controller.dispose();
      }
    }
  };
  // The monitor runs before tui's crash handler and keeps the default crash behaviour.
  const onCrash = (): void => {
    try {
      finish(true);
    } catch {}
  };
  process.on("uncaughtExceptionMonitor", onCrash);
  try {
    await controller.initChip();
    if (mcpSession !== undefined) {
      const { listenForMcp } = await import("../mcp/listener.ts");
      closeMcp = await listenForMcp(mcpSession, controller.mcp);
    }
    controller.startAudio();
    const app = runApp({ ...controller.options, ...appOptions, onSignal: () => finish(true) });
    started?.(app);
    const code = await app.done();
    finish(shouldRecover(code));
    return code;
  } finally {
    process.off("uncaughtExceptionMonitor", onCrash);
    finish(false);
  }
}
