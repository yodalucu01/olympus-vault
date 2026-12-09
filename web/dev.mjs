// Local preview of the site, behaving like production: static files from ./site, and /api/* and /demo/* proxied to the
// companion (hosted mode), as nginx does on the server (deploy/nginx.conf).
//   node web/dev.mjs                      → http://127.0.0.1:5701, companion at http://127.0.0.1:5894
//   PORT=5702 OLYMPUS_API=http://127.0.0.1:5900 node web/dev.mjs
// When the companion isn't running, the proxied routes answer 502 with a JSON error, like nginx would.
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "site");
const PORT = +process.env.PORT || 5701;
const API = new URL(process.env.OLYMPUS_API || "http://127.0.0.1:5894");
const T = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".mp4": "video/mp4", ".txt": "text/plain; charset=utf-8", ".json": "application/json", ".xml": "application/xml", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".glb": "model/gltf-binary" };
const SEC = { "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" };

function proxy(q, s) {
  // the companion only answers requests addressed to itself (DNS-rebinding guard) and from its own origin,
  // so the preview speaks to it the way nginx does: Host and Origin rewritten to the companion's
  const headers = { ...q.headers, host: API.host };
  if (headers.origin) headers.origin = API.origin;
  delete headers.referer;
  const up = http.request({ hostname: API.hostname, port: API.port || 80, method: q.method, path: q.url, headers, timeout: 60_000 }, (r) => {
    s.writeHead(r.statusCode || 502, r.headers); r.pipe(s);
  });
  const fail = (e) => {
    if (s.headersSent) { s.destroy(); return; }
    s.writeHead(502, { ...SEC, "content-type": "application/json", "cache-control": "no-store" })
      .end(JSON.stringify({ error: `the companion is not reachable at ${API.origin} (${e.code || e.message})` }));
  };
  up.on("timeout", () => up.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
  up.on("error", fail);
  q.pipe(up);
}

http.createServer((q, s) => {
  const url = new URL(q.url, "http://x");
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/demo/")) return proxy(q, s);
  if (q.method !== "GET" && q.method !== "HEAD") return s.writeHead(405, SEC).end();
  let p; try { p = decodeURIComponent(url.pathname); } catch { return s.writeHead(400, SEC).end(); }
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(ROOT, path.normalize(p)); if (!f.startsWith(ROOT)) return s.writeHead(403, SEC).end();
  fs.stat(f, (e, st) => {
    if (!e && st.isDirectory()) { s.writeHead(301, { ...SEC, location: url.pathname + "/" }).end(); return; }
    fs.readFile(f, (e2, d) => {
      if (e2) { s.writeHead(404, { ...SEC, "content-type": "text/plain" }).end("not found"); return; }
      s.writeHead(200, { ...SEC, "content-type": T[path.extname(f)] || "application/octet-stream", "cache-control": "no-cache" }); s.end(q.method === "HEAD" ? undefined : d);
    });
  });
}).listen(PORT, "127.0.0.1", () => console.log(`preview http://127.0.0.1:${PORT} · /api and /demo → ${API.origin}`));
