import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import "./renderer.css";

const container = document.querySelector("#terminal");
const terminal = new Terminal({
  fontFamily: 'Menlo, Consolas, "DejaVu Sans Mono", monospace',
  fontSize: 14,
  scrollback: 0,
  theme: { background: "#10121a" },
});
const fit = new FitAddon();
terminal.loadAddon(fit);
terminal.open(container);

// xterm restores its DOM renderer when the WebGL addon is disposed.
const webgl = new WebglAddon();
webgl.onContextLoss(() => webgl.dispose());
try {
  terminal.loadAddon(webgl);
} catch {
  // WebGL2 may be disabled or unavailable on this device.
  webgl.dispose();
}

fit.fit();
terminal.focus();

const bridge = window.chip1Terminal;
bridge.onOutput((bytes) => terminal.write(bytes));
const encoder = new TextEncoder();
function sendBytes(bytes) {
  const chunkSize = 64 * 1024;
  for (let i = 0; i < bytes.length; i += chunkSize) bridge.input(bytes.slice(i, i + chunkSize));
}
terminal.onData((text) => sendBytes(encoder.encode(text)));
terminal.onBinary((data) => sendBytes(Uint8Array.from(data, (ch) => ch.charCodeAt(0))));
terminal.onResize(({ cols, rows }) => bridge.resize(cols, rows));
bridge.ready(terminal.cols, terminal.rows);
new ResizeObserver(() => fit.fit()).observe(container);
