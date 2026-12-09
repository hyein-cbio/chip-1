import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, utilityProcess } from "electron";
import { getMessages } from "../dist/i18n/index.js";

const here = import.meta.dirname;
const entry = "chip1://renderer/index.html";
// This opt-in comes from the host launch arguments, never renderer IPC.
const mcpSession = process.argv.find(arg => arg.startsWith("--mcp-session="))?.slice("--mcp-session=".length);
const assets = new Map([
  ["/index.html", "text/html; charset=utf-8"],
  ["/renderer.js", "text/javascript; charset=utf-8"],
  ["/renderer.css", "text/css; charset=utf-8"],
]);
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

function installProtocol() {
  protocol.handle("chip1", async (request) => {
    const url = new URL(request.url);
    const type = assets.get(url.pathname);
    if (request.method !== "GET" || url.host !== "renderer" || !type) {
      return new Response(null, { status: 404 });
    }
    const bytes = await readFile(path.join(here, "..", "desktop-build", "renderer", url.pathname.slice(1)));
    return new Response(bytes, { headers: { "Content-Type": type, "Content-Security-Policy": csp } });
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
}

function validSize(cols, rows) {
  return Number.isInteger(cols) && cols >= 2 && cols <= 500 &&
    Number.isInteger(rows) && rows >= 1 && rows <= 300;
}

function openEditor() {
  const win = new BrowserWindow({
    title: "CHIP-1",
    width: 1200, height: 780,
    minWidth: 700, minHeight: 480,
    backgroundColor: "#10121a",
    show: false,
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  const contents = win.webContents;
  let editor;
  let spawned = false;
  let latestSize;
  let closeRequested = false;
  let rendererGone = false;
  let mayClose = false;

  function trusted(event) {
    return !contents.isDestroyed() && event.sender === contents &&
      event.senderFrame === contents.mainFrame && event.senderFrame?.url === entry;
  }

  function finish(error = false) {
    if (mayClose) return;
    mayClose = true;
    if (error) dialog.showErrorBox("CHIP-1", getMessages().desktop.stopped);
    if (!win.isDestroyed()) win.close();
  }

  function ready(event, cols, rows) {
    if (!trusted(event) || editor || !validSize(cols, rows)) return;
    latestSize = { cols, rows };
    const dataDir = path.join(app.getPath("documents"), "CHIP-1");
    editor = utilityProcess.fork(path.join(here, "editor.mjs"), [], {
      serviceName: "CHIP-1 editor",
      env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor" },
      stdio: "pipe",
    });
    editor.stdout.pipe(process.stdout, { end: false });
    editor.stderr.pipe(process.stderr, { end: false });
    editor.once("spawn", () => {
      spawned = true;
      editor.postMessage({
        type: "start",
        ...latestSize,
        saveDir: path.join(dataDir, "songs"),
        exportDir: path.join(dataDir, "exports"),
        mcpSession,
        audioPath: path.join(app.isPackaged ? process.resourcesPath : path.join(here, "..", "desktop-build"), "chip1-audio"),
      });
      if (rendererGone) editor.postMessage({ type: "host-lost" });
      else if (closeRequested) editor.postMessage({ type: "quit" });
    });
    editor.on("message", (message) => {
      if (message.type === "output" && !contents.isDestroyed() && !rendererGone) {
        contents.send("terminal:output", message.bytes);
      }
    });
    editor.on("error", (type, location) => console.error("CHIP-1 editor:", type, location));
    editor.once("exit", (code) => finish(code !== 0));
  }

  function resize(event, cols, rows) {
    if (!trusted(event) || !validSize(cols, rows)) return;
    latestSize = { cols, rows };
    if (spawned) editor.postMessage({ type: "resize", ...latestSize });
  }

  function input(event, bytes) {
    if (trusted(event) && spawned && bytes instanceof Uint8Array && bytes.byteLength <= 64 * 1024) {
      editor.postMessage({ type: "input", bytes });
    }
  }

  ipcMain.on("terminal:ready", ready);
  ipcMain.on("terminal:resize", resize);
  ipcMain.on("terminal:input", input);

  win.on("close", (event) => {
    if (mayClose || !editor) return;
    event.preventDefault();
    closeRequested = true;
    if (spawned) editor.postMessage({ type: "quit" });
  });
  win.once("closed", () => {
    ipcMain.off("terminal:ready", ready);
    ipcMain.off("terminal:resize", resize);
    ipcMain.off("terminal:input", input);
  });
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-frame-navigate", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.on("preload-error", (_event, _preloadPath, error) => {
    console.error(error);
    finish(true);
  });
  contents.on("render-process-gone", () => {
    rendererGone = true;
    if (spawned) editor.postMessage({ type: "host-lost" });
    else if (!editor) finish(true);
  });
  win.once("ready-to-show", () => win.show());
  win.loadURL(entry).catch((error) => {
    console.error(error);
    finish(true);
  });
}

function handleSquirrelEvent() {
  if (process.platform !== "win32") return false;
  const event = process.argv[1];
  if (event === "--squirrel-obsolete") return true;
  const action = event === "--squirrel-install" || event === "--squirrel-updated" ? "--createShortcut" :
    event === "--squirrel-uninstall" ? "--removeShortcut" : null;
  if (!action) return false;

  const updater = path.resolve(path.dirname(process.execPath), "..", "Update.exe");
  const update = spawn(updater, [action, path.basename(process.execPath)], { windowsHide: true });
  update.once("exit", () => app.quit());
  update.once("error", (error) => {
    console.error(error);
    app.quit();
  });
  return true;
}

app.setName("CHIP-1");
if (!handleSquirrelEvent()) {
  if (process.platform === "win32") app.setAppUserModelId("com.squirrel.chip1.CHIP-1");
  protocol.registerSchemesAsPrivileged([
    { scheme: "chip1", privileges: { standard: true, secure: true } },
  ]);
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(() => {
    installProtocol();
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: process.platform === "darwin" ? "appMenu" : "fileMenu" },
      { role: "editMenu" },
      { role: "windowMenu" },
    ]));
    openEditor();
  });
} else if (process.argv[1] === "--squirrel-obsolete") {
  app.quit();
}
