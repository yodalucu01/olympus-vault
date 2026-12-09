// Small JSON files in the data folder. Every change re-reads the file and writes it back atomically (temp file +
// rename), so the dashboard server and a command run from another terminal never overwrite each other's changes.
import { readFileSync, writeFileSync, renameSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { CONFIG } from "./config.mjs";

export function store(name, fallback) {
  const file = join(CONFIG.dataDir, name);
  const read = () => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return structuredClone(fallback); } };
  const write = (v) => {
    if (v === null) return rmSync(file, { force: true });
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    writeFileSync(tmp, JSON.stringify(v, null, 1), { mode: 0o600 });
    renameSync(tmp, file);
  };
  return {
    file, read, write, exists: () => existsSync(file),
    /// read, change, write back; returns what fn returns
    update(fn) { const d = read(); const out = fn(d); write(d); return out; },
  };
}
