// The only bridge between the page and the app: a handful of named calls over IPC. No Node, no Electron objects,
// no network API reach the page through here.
const { contextBridge, ipcRenderer } = require("electron");

const unwrap = (r) => { if (!r || r.ok !== true) throw new Error(r?.error || "failed"); return r.result; };

contextBridge.exposeInMainWorld("olympus", Object.freeze({
  call: (cmd, args) => ipcRenderer.invoke("vault", String(cmd), args ?? {}).then(unwrap),
  saveFile: (name, text) => ipcRenderer.invoke("file:save", String(name), String(text)).then(unwrap),
  openFile: () => ipcRenderer.invoke("file:open").then(unwrap),
  about: () => ipcRenderer.invoke("app:about").then(unwrap),
  netStatus: () => ipcRenderer.invoke("app:net").then(unwrap),
  onProgress: (fn) => { const h = (_e, p) => fn(p); ipcRenderer.on("progress", h); return () => ipcRenderer.removeListener("progress", h); },
  onLock: (fn) => { ipcRenderer.on("lock", () => fn()); },
}));
