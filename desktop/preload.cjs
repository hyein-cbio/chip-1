const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("chip1Terminal", {
  ready: (cols, rows) => ipcRenderer.send("terminal:ready", cols, rows),
  resize: (cols, rows) => ipcRenderer.send("terminal:resize", cols, rows),
  input: (bytes) => ipcRenderer.send("terminal:input", bytes),
  onOutput: (listener) => {
    ipcRenderer.on("terminal:output", (_event, bytes) => listener(bytes));
  },
});
