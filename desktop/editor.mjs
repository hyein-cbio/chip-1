import { EventEmitter } from "node:events";
import { runApp } from "tui";
import { stripUnsafeText } from "../dist/model/songSchema.js";
import { createChip1App } from "../dist/ui/app.js";

const port = process.parentPort;
const output = Object.assign(new EventEmitter(), {
  isTTY: true,
  columns: 80,
  rows: 24,
  write(bytes) {
    port.postMessage({ type: "output", bytes: typeof bytes === "string" ? Buffer.from(bytes) : bytes });
  },
});
const input = Object.assign(new EventEmitter(), {
  isTTY: true,
  resume() {},
  pause() {},
  // tui writes bracketed-paste control sequences to the paired input stream.
  write: (bytes) => output.write(bytes),
});

let controller;
let ui;
let pendingStop;
let started = false;

function recover() {
  try {
    const saved = controller?.saveRecovery();
    if (saved) console.error(stripUnsafeText("CHIP-1 recovery: " + saved));
  } catch (error) {
    console.error(stripUnsafeText(String(error)));
  }
}

function resize({ cols, rows }) {
  output.columns = cols;
  output.rows = rows;
  output.emit("resize");
}

async function start(message) {
  resize(message);
  controller = createChip1App({
    saveDir: message.saveDir,
    exportDir: message.exportDir,
    // Use the packaged executable; never look for a compiler in the macOS desktop app.
    audioBackends: process.platform === "darwin"
      ? [{ kind: "coreaudio", label: "CoreAudio 44.1kHz", command: message.audioPath, args: [] }]
      : undefined,
    onQuit: () => ui?.stop(),
  });
  let closeMcp;
  try {
    await controller.initChip();
    if (message.mcpSession !== undefined) {
      const { listenForMcp } = await import("../dist/mcp/listener.js");
      closeMcp = await listenForMcp(message.mcpSession, controller.mcp);
    }
    controller.startAudio();
    ui = runApp({ ...controller.options, input, output });
    if (pendingStop === "quit") controller.requestQuit();
    if (pendingStop === "host-lost") ui.stop();
    const code = await ui.done();
    if (code !== 0 || pendingStop === "host-lost") recover();
    return pendingStop === "host-lost" ? 1 : code === 130 ? 0 : code;
  } finally {
    try {
      closeMcp?.();
    } finally {
      controller.dispose();
    }
  }
}

port.on("message", ({ data }) => {
  if (data.type === "start" && !started) {
    started = true;
    start(data).then((code) => process.exit(code), (error) => {
      recover();
      console.error(stripUnsafeText(String(error)));
      process.exit(1);
    });
  } else if (data.type === "resize") {
    resize(data);
  } else if (data.type === "input" && ui) {
    input.emit("data", data.bytes);
  } else if (data.type === "host-lost") {
    pendingStop = "host-lost";
    ui?.stop();
  } else if (data.type === "quit") {
    if (ui) controller.requestQuit();
    else if (pendingStop !== "host-lost") pendingStop = "quit";
  }
});
