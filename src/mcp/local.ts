import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readlinkSync, renameSync, rmdirSync, symlinkSync, unlinkSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { userInfo } from "node:os";
import path from "node:path";
import { isRecord } from "../model/songSchema.ts";
import { validSessionName } from "./sessionName.ts";
import { EditError, fail } from "./tools.ts";

export const REQUEST_LIMIT = 256 * 1024;
export const RESPONSE_LIMIT = 512 * 1024;
export const TIMEOUT = 67_000;
export type ToolReply = { ok: true; data: object } | { ok: false; code: string; message: string };

function isToolReply(value: unknown): value is ToolReply {
  if (!isRecord(value)) return false;
  if (value.ok === true) return isRecord(value.data);
  return value.ok === false && typeof value.code === "string" && typeof value.message === "string";
}

function requirePrivateDirectory(directory: string, uid: number, create: boolean): void {
  if (create) {
    try { mkdirSync(directory, { mode: 0o700 }); }
    catch (err) { if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err; }
  }
  let stat;
  try { stat = lstatSync(directory); }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT")
      fail("SESSION_NOT_CONNECTED", "Start CHIP-1 with --mcp-session and the same session name.");
    throw err;
  }
  // Never chmod/follow a pre-existing path. The socket is reachable only through this owner-only directory.
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o777) !== 0o700)
    fail("UNSAFE_SOCKET_DIRECTORY", "The CHIP-1 socket directory is not private to this user.");
}

function shortRuntimeDirectory(directory: string, uid: number, create: boolean): string {
  const marker = path.join(directory, "short-runtime");
  const current = (): string | null => {
    try {
      const target = readlinkSync(marker);
      if (!/^\/tmp\/chip1-mcp-[a-zA-Z0-9]{6}$/.test(target)) return null;
      requirePrivateDirectory(target, uid, false);
      return target;
    } catch (err) {
      if (["ENOENT", "SESSION_NOT_CONNECTED", "UNSAFE_SOCKET_DIRECTORY"].includes((err as NodeJS.ErrnoException).code ?? "")) return null;
      throw err;
    }
  };
  const existing = current();
  if (existing) return existing;
  if (!create) fail("SESSION_NOT_CONNECTED", "Start CHIP-1 with --mcp-session and the same session name.");

  // Serialize marker repair so concurrent editors cannot publish different runtime paths.
  const lock = path.join(directory, "short-runtime.lock");
  try { mkdirSync(lock, { mode: 0o700 }); }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST")
      fail(
        "EDITOR_BUSY",
        `The MCP runtime pointer is being set up. If no editor is setting it up, remove only the staged link ` +
          `${path.join(lock, "pointer")} if present, then remove the lock directory ${lock}. ` +
          "Leave any published runtime directory in place.",
      );
    throw err;
  }
  try {
    const repaired = current();
    if (repaired) return repaired;
    const candidate = mkdtempSync("/tmp/chip1-mcp-");
    const staged = path.join(lock, "pointer");
    try {
      requirePrivateDirectory(candidate, uid, false);
      symlinkSync(candidate, staged);
      renameSync(staged, marker);
      return candidate;
    } catch (err) {
      if (lstatSync(staged, { throwIfNoEntry: false })) unlinkSync(staged);
      rmdirSync(candidate);
      throw err;
    }
  } finally {
    rmdirSync(lock);
  }
}

export function endpoint(name: string, create: boolean): string {
  if (!validSessionName(name)) fail("INVALID_SESSION", "Choose 1–32 letters, digits, underscores or hyphens for the session name.");
  if (process.platform === "win32" || !process.getuid)
    fail("UNSUPPORTED_PLATFORM", "The private MCP editor socket is currently supported on macOS and Linux.");
  const uid = process.getuid();
  // Use the OS account home: the editor and stdio client may get different HOME or TMPDIR values.
  const directory = path.join(userInfo().homedir, ".chip1-mcp");
  requirePrivateDirectory(directory, uid, create);
  const filename = `${createHash("sha256").update(name).digest("hex").slice(0, 16)}.sock`;
  const socketPath = path.join(directory, filename);
  const maxSocketPathBytes = process.platform === "linux" ? 107 : 103;
  if (Buffer.byteLength(socketPath) <= maxSocketPathBytes) return socketPath;
  return path.join(shortRuntimeDirectory(directory, uid, create), filename);
}

export function onceLine(socket: Socket, limit: number, receive: (line: string) => void): void {
  const parts: Buffer[] = [];
  let size = 0;
  let received = false;
  socket.on("data", (chunk: Buffer) => {
    const end = chunk.indexOf(10);
    // One newline-terminated request or response, no pipelining.
    if (received || (end >= 0 && end !== chunk.length - 1) || size + chunk.length > limit) {
      socket.destroy();
      return;
    }
    parts.push(chunk);
    size += chunk.length;
    if (end >= 0) {
      received = true;
      const bytes = Buffer.concat(parts, size);
      parts.length = 0;
      receive(bytes.toString("utf8", 0, size - 1));
    }
  });
}

export function toolFailure(err: unknown): ToolReply {
  return err instanceof EditError ? { ok: false, code: err.code, message: err.message }
    : { ok: false, code: "EDITOR_ERROR", message: "The editor could not complete the request." };
}

export async function callEditor(session: string, name: string, input: unknown, signal: AbortSignal): Promise<ToolReply> {
  const address = endpoint(session, false);
  if (signal.aborted) fail("CANCELLED", "Request cancelled.");
  const payload = JSON.stringify({ name, input }) + "\n";
  if (Buffer.byteLength(payload) > REQUEST_LIMIT) fail("INVALID_INPUT", "The edit is too large for a single request.");
  return new Promise((resolve, reject) => {
    const socket = createConnection(address);
    const cancel = () => socket.destroy(new EditError("CANCELLED", "Request cancelled."));
    signal.addEventListener("abort", cancel, { once: true });
    socket.setTimeout(TIMEOUT, () => socket.destroy(new EditError("SESSION_TIMEOUT", "Editor session timed out.")));
    socket.once("connect", () => socket.write(payload));
    socket.on("error", (err) =>
      reject(
        err instanceof EditError
          ? err
          : new EditError("SESSION_NOT_CONNECTED", "Check that CHIP-1 is running with the same --mcp-session name."),
      ),
    );
    socket.once("close", () => {
      signal.removeEventListener("abort", cancel);
      reject(new EditError("SESSION_CLOSED", "The editor closed the request without a response."));
    });
    onceLine(socket, RESPONSE_LIMIT, line => {
      let response: unknown;
      try { response = JSON.parse(line); } catch { /* malformed replies use the same error */ }
      if (isToolReply(response)) resolve(response);
      else reject(new EditError("INVALID_RESPONSE", "The editor returned an invalid response."));
      socket.destroy();
    });
  });
}
