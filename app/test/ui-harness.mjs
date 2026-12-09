// Serves the built renderer in a normal browser with window.olympus wired to the real service over HTTP.
// For screenshots only (marketing site / docs). node test/ui-harness.mjs [port]
import { createServer } from "node:http";
import { readFileSync, existsSync, mkdtempSync } from "node:fs";
import { join, extname } from "node:path";
import { tmpdir } from "node:os";
import { createService } from "../src/service/service.mjs";
const port = Number(process.argv[2] || 5711), root = new URL("../dist/renderer/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const svc = createService({ dataDir: mkdtempSync(join(tmpdir(), "olympus-ui-")), onProgress: () => {} });
const shim = `window.olympus={call:(c,a)=>fetch('/call',{method:'POST',body:JSON.stringify({c,a:a||{}})}).then(r=>r.json()).then(r=>{if(!r.ok)throw new Error(r.error);return r.result}),saveFile:async()=>null,openFile:async()=>null,about:async()=>({version:'0.1.0',offline:true}),netStatus:async()=>({online:false,blocked:true,interfaces:0}),onProgress:()=>()=>{},onLock:()=>{}};`;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".webp": "image/webp" };
createServer(async (req, res) => {
  if (req.url === "/call") { let b = ""; for await (const c of req) b += c; const { c, a } = JSON.parse(b);
    try { res.end(JSON.stringify({ ok: true, result: await svc[c](a) })); } catch (e) { res.end(JSON.stringify({ ok: false, error: e.message })); } return; }
  if (req.url === "/shim.js") { res.setHeader("content-type", "text/javascript"); return res.end(shim); }
  const p = join(root, decodeURIComponent(req.url.split("?")[0]) === "/" ? "index.html" : decodeURIComponent(req.url.split("?")[0]));
  if (!existsSync(p)) { res.statusCode = 404; return res.end(); }
  let body = readFileSync(p);
  if (p.endsWith("index.html")) body = String(body).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "").replace("<script src=\"app.js\"", "<script src=\"/shim.js\"></script><script src=\"app.js\"");
  res.setHeader("content-type", types[extname(p)] || "application/octet-stream"); res.end(body);
}).listen(port, "127.0.0.1", () => console.log("ui harness http://127.0.0.1:" + port));
