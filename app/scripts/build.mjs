// Bundles the app into dist/: main process, preload, vault worker (with the core and its @noble deps inlined) and the
// page (with the local QR libraries inlined). Nothing in dist/ loads anything from outside dist/.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "renderer"), { recursive: true });
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const ver = (n) => JSON.parse(readFileSync(join(root, "node_modules", n, "package.json"), "utf8")).version;

const node = { bundle: true, platform: "node", format: "cjs", target: "node22", external: ["electron"], legalComments: "none", logLevel: "warning" };
await build({ ...node, entryPoints: [join(root, "src/main/main.mjs")], outfile: join(dist, "main.cjs") });
await build({ ...node, entryPoints: [join(root, "src/preload.cjs")], outfile: join(dist, "preload.cjs") });
await build({ ...node, entryPoints: [join(root, "src/service/worker.mjs")], outfile: join(dist, "worker.cjs") });
await build({ bundle: true, platform: "browser", format: "iife", target: "chrome130", entryPoints: [join(root, "src/renderer/app.js")], outfile: join(dist, "renderer/app.js"), legalComments: "none", logLevel: "warning",
  define: { __APP_VERSION__: JSON.stringify(pkg.version) } });

for (const f of ["index.html", "styles.css"]) cpSync(join(root, "src/renderer", f), join(dist, "renderer", f));
cpSync(join(root, "src/renderer/fonts"), join(dist, "renderer/fonts"), { recursive: true });
cpSync(join(root, "src/renderer/img"), join(dist, "renderer/img"), { recursive: true });

const coreSha = createHash("sha256").update(readFileSync(join(root, "core/index.mjs"))).digest("hex");
writeFileSync(join(dist, "build-info.json"), JSON.stringify({
  version: pkg.version, built: new Date().toISOString(), core: { file: "core/index.mjs", sha256: coreSha },
  crypto: { "@noble/post-quantum": ver("@noble/post-quantum"), "@noble/hashes": ver("@noble/hashes"), "@noble/ciphers": ver("@noble/ciphers"), "@scure/bip39": ver("@scure/bip39") },
  ui: { qrcode: ver("qrcode"), jsqr: ver("jsqr") },
}, null, 2));
console.log("built dist/ (main, preload, worker, renderer)");
