// Worker thread: runs the vault service off the main process's event loop, one command at a time.
import { parentPort, workerData } from "node:worker_threads";
import { createService } from "./service.mjs";

const svc = createService({ dataDir: workerData.dataDir, onProgress: (p) => parentPort.postMessage({ progress: p }) });
let chain = Promise.resolve();
parentPort.on("message", ({ id, cmd, args }) => {
  chain = chain.then(async () => {
    try {
      if (!Object.prototype.hasOwnProperty.call(svc, cmd) || typeof svc[cmd] !== "function") throw new Error("unknown command");
      const result = await svc[cmd](args || {});
      parentPort.postMessage({ id, ok: true, result: JSON.parse(JSON.stringify(result, (_k, v) => (typeof v === "bigint" ? v.toString() : v))) });
    } catch (e) {
      parentPort.postMessage({ id, ok: false, error: String(e?.message || e) });
    }
  });
});
parentPort.postMessage({ ready: true });
