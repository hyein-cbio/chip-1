import { lstatSync, unlinkSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { EditorSession, type EditorMcpHooks } from "./editor.ts";
import { endpoint, onceLine, REQUEST_LIMIT, RESPONSE_LIMIT, TIMEOUT, toolFailure, type ToolReply } from "./local.ts";
import { fail, parseTool } from "./tools.ts";

const FRAME_TIMEOUT = 5_000;
const MAX_CONNECTIONS = 16;

function connectionRefused(address: string): Promise<boolean> {
  return new Promise(resolve => {
    const socket = createConnection(address);
    socket.once("connect", () => { socket.destroy(); resolve(false); });
    socket.once("error", err => resolve((err as NodeJS.ErrnoException).code === "ECONNREFUSED"));
    socket.setTimeout(500, () => { socket.destroy(); resolve(false); });
  });
}

export async function listenForMcp(name: string, hooks: EditorMcpHooks): Promise<() => void> {
  const address = endpoint(name, true);
  const editor = new EditorSession(hooks);
  const sockets = new Set<Socket>();
  const server = createServer(socket => {
    sockets.add(socket);
    const abort = new AbortController();
    const frameDeadline = setTimeout(() => socket.destroy(), FRAME_TIMEOUT);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => { clearTimeout(frameDeadline); sockets.delete(socket); abort.abort(); });
    onceLine(socket, REQUEST_LIMIT, line => {
      clearTimeout(frameDeadline);
      socket.setTimeout(TIMEOUT, () => socket.destroy());
      void (async () => {
        let result: ToolReply;
        try {
          let message;
          try { message = JSON.parse(line); } catch { fail("INVALID_INPUT", "Invalid JSON request."); }
          const data = await editor.run(parseTool(message?.name, message?.input), abort.signal);
          result = { ok: true, data };
        } catch (err) {
          result = toolFailure(err);
        }
        if (!socket.destroyed) {
          const encoded = JSON.stringify(result) + "\n";
          socket.end(Buffer.byteLength(encoded) <= RESPONSE_LIMIT ? encoded
            : '{"ok":false,"code":"RESPONSE_LIMIT","message":"Request fewer notes or bars."}\n');
        }
      })();
    });
  });
  server.maxConnections = MAX_CONNECTIONS;
  const listen = () => new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(address, () => { server.off("error", reject); resolve(); });
  });
  const occupied = () => fail("SESSION_IN_USE", "This MCP session name is occupied. Start the editor with another name.");
  await listen().catch(async err => {
    if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE") throw err;
    const node = lstatSync(address, { throwIfNoEntry: false });
    if (!node?.isSocket() || node.uid !== process.getuid?.() || !await connectionRefused(address)) occupied();
    // Only this user can add entries to the private directory, and nothing answers here:
    // an editor that ended without closing its server left the socket behind.
    unlinkSync(address);
    await listen().catch(occupied);
  });
  // Node removes the socket file when its owning server closes.
  server.on("error", () => stop());
  function stop() {
    for (const socket of sockets) socket.destroy();
    server.close();
  }
  return stop;
}
