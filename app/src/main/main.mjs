// Olympus Vault, main process. Its jobs: open one locked-down window, refuse every way out to the internet, and pass
// a fixed list of named commands between the page and the vault service (which runs in a worker thread).
import { app, BrowserWindow, session, ipcMain, dialog, Menu, powerMonitor, nativeImage } from "electron";
import { Worker } from "node:worker_threads";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync, statSync, mkdtempSync, existsSync } from "node:fs";
import { join, basename, extname, relative } from "node:path";
import { tmpdir } from "node:os";

const SELFTEST = process.argv.includes("--selftest");
const SELFTEST_OUT = (process.argv.find((a) => a.startsWith("--selftest-out=")) || "").slice(15) || null;
const SHOTS = (process.argv.find((a) => a.startsWith("--shots=")) || "").slice(8) || null; // dev only: screenshots of every screen
const DIST = __dirname; // dist/ (inside app.asar when packaged)
const RENDERER = join(DIST, "renderer", "index.html");
const RENDERER_URL_PREFIX = "file://";

// ---------------------------------------------------------------- 1. before anything starts: no network, ever
// The page's own policy (CSP connect-src 'none') is the first wall; these are the walls behind it.
app.enableSandbox();                                                         // every renderer sandboxed
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND");     // no name ever resolves
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
app.commandLine.appendSwitch("disable-domain-reliability");
app.commandLine.appendSwitch("disable-breakpad");
app.commandLine.appendSwitch("no-pings");
app.commandLine.appendSwitch("disable-features", "AutofillServerCommunication,MediaRouter,OptimizationHints,Translate,SpellcheckService,CertificateTransparencyComponentUpdater");
if (SELFTEST || SHOTS) app.setPath("userData", mkdtempSync(join(tmpdir(), "olympus-selftest-")));
if (!SELFTEST && !app.requestSingleInstanceLock()) app.quit();

const net = { cancelled: 0, last: [] };
const isLocal = (url) => /^(file|devtools|chrome-devtools|data|blob):/i.test(url);

// ---------------------------------------------------------------- 2. the vault worker
let worker, seq = 0;
const waiting = new Map();
function startWorker() {
  const file = join(DIST, "worker.cjs").replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
  worker = new Worker(file, { workerData: { dataDir: app.getPath("userData") } });
  worker.on("message", (m) => {
    if (m.progress) { win?.webContents.send("progress", m.progress); return; }
    if (m.id == null) return;
    const w = waiting.get(m.id); if (!w) return; waiting.delete(m.id);
    w(m.ok ? { ok: true, result: m.result } : { ok: false, error: m.error });
  });
  worker.on("error", (e) => { for (const w of waiting.values()) w({ ok: false, error: "the vault worker stopped: " + e.message }); waiting.clear(); });
  worker.on("exit", () => { worker = null; });
}
const toWorker = (cmd, args) => new Promise((resolve) => { if (!worker) startWorker(); const id = ++seq; waiting.set(id, resolve); worker.postMessage({ id, cmd, args }); });

const COMMANDS = new Set(["status", "networks", "newSeed", "confirmSeed", "restoreWords", "restoreShares", "create", "unlock", "lock", "changePassword", "overview",
  "backupWords", "backupShares", "genesis", "setVaultAddress", "sync", "prepare", "sign", "confirmPending", "history", "bundle", "exportState", "openExport",
  "verify", "decodeFrames", "erase"]);

// Only our own page may call in.
const fromOurPage = (e) => { const u = e.senderFrame?.url || ""; return u.startsWith(RENDERER_URL_PREFIX) && u.split(/[?#]/)[0].endsWith("/renderer/index.html") && e.senderFrame === e.sender.mainFrame; };

// ---------------------------------------------------------------- 3. IPC: the whole surface the page can reach
ipcMain.handle("vault", async (e, cmd, args) => {
  if (!fromOurPage(e)) return { ok: false, error: "refused" };
  if (!COMMANDS.has(cmd)) return { ok: false, error: "unknown command" };
  if (args != null && typeof args !== "object") return { ok: false, error: "bad arguments" };
  return toWorker(cmd, args);
});

const safeName = (n) => basename(String(n)).replace(/[^\w.\- ]+/g, "_").slice(0, 96) || "olympus.txt";
ipcMain.handle("file:save", async (e, name, text) => {
  if (!fromOurPage(e)) return { ok: false, error: "refused" };
  if (typeof text !== "string" || text.length > 8 * 1024 * 1024) return { ok: false, error: "nothing to save" };
  const r = await dialog.showSaveDialog(win, { title: "Save", defaultPath: join(app.getPath("downloads"), safeName(name)), filters: [{ name: extname(safeName(name)).slice(1).toUpperCase() || "File", extensions: [extname(safeName(name)).slice(1) || "txt"] }] });
  if (r.canceled || !r.filePath) return { ok: true, result: null };
  writeFileSync(r.filePath, text, { mode: 0o600 });
  return { ok: true, result: r.filePath };
});
ipcMain.handle("file:open", async (e) => {
  if (!fromOurPage(e)) return { ok: false, error: "refused" };
  const r = await dialog.showOpenDialog(win, { title: "Open an Olympus file", properties: ["openFile"], filters: [{ name: "Olympus files", extensions: ["json", "txt", "olympus"] }, { name: "All files", extensions: ["*"] }] });
  if (r.canceled || !r.filePaths[0]) return { ok: true, result: null };
  const p = r.filePaths[0];
  if (statSync(p).size > 4 * 1024 * 1024) return { ok: false, error: "this file is too big to be an Olympus file" };
  return { ok: true, result: { name: basename(p), text: readFileSync(p, "utf8") } };
});

function hashTree(dir, base = dir, out = []) {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) hashTree(p, base, out);
    else out.push({ file: relative(base, p).replace(/\\/g, "/"), sha256: createHash("sha256").update(readFileSync(p)).digest("hex"), bytes: statSync(p).size });
  }
  return out;
}
ipcMain.handle("app:about", async (e) => {
  if (!fromOurPage(e)) return { ok: false, error: "refused" };
  let info = {}; try { info = JSON.parse(readFileSync(join(DIST, "build-info.json"), "utf8")); } catch {}
  let asar = null;
  if (app.isPackaged) {
    const p = join(process.resourcesPath, "app.asar");
    process.noAsar = true;
    try { if (existsSync(p)) asar = { file: "resources/app.asar", sha256: createHash("sha256").update(readFileSync(p)).digest("hex"), bytes: statSync(p).size }; } finally { process.noAsar = false; }
  }
  return { ok: true, result: { app: app.getVersion(), name: app.getName(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, v8: process.versions.v8,
    packaged: app.isPackaged, build: info, asar, files: hashTree(DIST).filter((f) => f.file !== "build-info.json") } };
});
ipcMain.handle("app:net", async (e) => {
  if (!fromOurPage(e)) return { ok: false, error: "refused" };
  return { ok: true, result: { cancelled: net.cancelled, last: net.last.slice(-5), sandbox: true, contextIsolation: true, nodeIntegration: false, resolver: "MAP * ~NOTFOUND" } };
});

// ---------------------------------------------------------------- 4. every web contents: no navigation, no popups, no webviews
app.on("web-contents-created", (_e, wc) => {
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (ev) => ev.preventDefault());
  wc.on("will-frame-navigate", (ev) => { if (!isLocal(ev.url)) ev.preventDefault(); });
  wc.on("will-redirect", (ev) => ev.preventDefault());
  wc.on("will-attach-webview", (ev) => ev.preventDefault());
});
app.on("remote-require", (ev) => ev.preventDefault?.());   // legacy remote module: refused (removed from Electron anyway)
app.on("remote-get-global", (ev) => ev.preventDefault?.());

let win = null;
function harden(ses) {
  // The network layer: anything that isn't a local file is cancelled before a socket opens.
  ses.webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, (d, cb) => {
    if (isLocal(d.url)) return cb({});
    net.cancelled++; net.last.push({ t: Date.now(), url: d.url.slice(0, 80), type: d.resourceType }); if (net.last.length > 20) net.last.shift();
    cb({ cancel: true });
  });
  ses.webRequest.onHeadersReceived((d, cb) => cb({ responseHeaders: { ...d.responseHeaders, "Content-Security-Policy": [CSP] } }));
  // Permissions: the camera, only for our own page, only video (QR scanning). Everything else: no.
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    const ours = String(details?.requestingUrl || wc.getURL()).startsWith(RENDERER_URL_PREFIX);
    if (permission === "media" && ours && (details.mediaTypes || []).every((t) => t === "video")) return cb(true);
    if (permission === "clipboard-sanitized-write" && ours) return cb(true);
    cb(false);
  });
  ses.setPermissionCheckHandler((wc, permission, origin, details) => {
    const ours = String(details?.requestingUrl || origin || wc?.getURL() || "").startsWith(RENDERER_URL_PREFIX) || origin === "file:///";
    return ours && (permission === "media" || permission === "clipboard-sanitized-write");
  });
  ses.setDevicePermissionHandler(() => false);
  ses.setDisplayMediaRequestHandler((_req, cb) => cb({}));
  ses.on("will-download", (ev) => ev.preventDefault());
  ses.setSpellCheckerEnabled(false);
  ses.setProxy({ mode: "fixed_servers", proxyRules: "http=0.0.0.0:0;https=0.0.0.0:0;socks=0.0.0.0:0" }).catch(() => {}); // a dead proxy, in case anything slips past
}
export const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob: mediastream:; connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function createWindow() {
  const icon = nativeImage.createFromPath(join(DIST, "renderer", "img", "mark.png"));
  win = new BrowserWindow({
    width: 1280, height: 840, minWidth: 1060, minHeight: 700, show: false, backgroundColor: "#050505", title: "Olympus Vault", icon, autoHideMenuBar: true,
    webPreferences: {
      preload: join(DIST, "preload.cjs"), contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, nodeIntegrationInSubFrames: false, sandbox: true,
      webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, spellcheck: false, navigateOnDragDrop: false, experimentalFeatures: false, enableWebSQL: false,
      safeDialogs: true, devTools: !app.isPackaged || process.env.OLYMPUS_DEVTOOLS === "1",
    },
  });
  win.once("ready-to-show", () => { if (!SELFTEST) win.show(); });
  win.on("closed", () => { win = null; });
  win.loadFile(RENDERER);
  if (SELFTEST) win.webContents.once("did-finish-load", () => runSelftest());
  if (SHOTS && !app.isPackaged) win.webContents.once("did-finish-load", () => runShots().catch((e) => { console.error(e); app.exit(1); }));
}

// ---------------------------------------------------------------- 5. self-test (npm run test:electron, or the packaged exe with --selftest)
async function runSelftest() {
  const out = { electron: process.versions.electron, packaged: app.isPackaged };
  try {
    out.page = await win.webContents.executeJavaScript("window.__olympusSelfTest ? window.__olympusSelfTest() : null", true);
    const wp = win.webContents.getLastWebPreferences();
    out.webPreferences = { contextIsolation: wp.contextIsolation, nodeIntegration: wp.nodeIntegration, sandbox: wp.sandbox, webSecurity: wp.webSecurity };
    // The network layer on its own (below the page's CSP): a request from the session must be cancelled.
    out.sessionFetch = await session.defaultSession.fetch("https://example.com/").then((r) => "REACHED " + r.status, (e) => "blocked: " + String(e.message || e).slice(0, 80));
    out.cancelledByNetworkLayer = net.cancelled;
    out.ipc = await toWorker("networks", {}).then((r) => r.ok && r.result.length === 7);
    const ok = out.page?.ok && out.webPreferences.contextIsolation && !out.webPreferences.nodeIntegration && out.webPreferences.sandbox && /^blocked/.test(out.sessionFetch) && out.ipc;
    out.ok = !!ok;
  } catch (e) { out.ok = false; out.error = String(e.message || e); }
  const text = JSON.stringify(out, null, 2);
  console.log("SELFTEST " + text);
  if (SELFTEST_OUT) writeFileSync(SELFTEST_OUT, text);
  app.exit(out.ok ? 0 : 1);
}

async function runShots() {
  const { mkdirSync } = await import("node:fs");
  mkdirSync(SHOTS, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const shot = async (name) => { await wait(900); const img = await win.webContents.capturePage(); writeFileSync(join(SHOTS, name + ".png"), img.toPNG()); console.log("shot", name); };
  const w = async (cmd, args) => { const r = await toWorker(cmd, args); if (!r.ok) throw new Error(cmd + ": " + r.error); return r.result; };
  await wait(1500); await shot("01-welcome");
  await js("window.__olympusDev.wizard('new')"); await wait(600); await shot("02-wizard-words");
  await js("window.__olympusDev.wizard('new', 2)"); await shot("02b-wizard-settings");
  await js("window.__olympusDev.wizard('shares', 0)"); await shot("02c-wizard-shares");
  const seed = await w("newSeed", {});
  await w("confirmSeed", { answers: Object.fromEntries(seed.challenge.map((i) => [i, seed.words[i]])) });
  await w("create", { password: "password123", chainId: 4663, mode: "fast", chainLen: 64, wotsHeight: 4, guardian: "0x" + "6a".repeat(20), evacuateTo: "0x" + "c0".repeat(20), label: "Treasury" });
  await w("setVaultAddress", { input: "0x65d57c9134602600c3fe43a07b451cfb367441bf" });
  await w("sync", { input: JSON.stringify({ type: "sync", vault: "0x65d57c9134602600c3fe43a07b451cfb367441bf", nonce: 0, chain_used: 0, next_leaf: 0, mode: 0, epoch: 0, balances: [{ symbol: "USDG", address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", decimals: 6, amount: "12540250000" }, { symbol: "ETH", address: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE", decimals: 18, amount: "842000000000000000" }] }) });
  for (const a of [{ type: "allowance", name: "Scout", agent: "0x" + "a9".repeat(20), tokenKind: "stable", daily: "5", total: "50", days: 30, recipientMode: "any" }, { type: "relayer", relayer: "0x" + "7e".repeat(20), allowed: true }, { type: "send", tokenKind: "stable", amount: "250", to: "0x" + "b0".repeat(20) }]) { const p = await w("prepare", a); await w("sign", { draftId: p.draftId }); }
  for (const [p, n] of [["vault", "03-vault"], ["send", "04-send"], ["agents", "06-agents"], ["guardian", "07-guardian"], ["keys", "08-keys"], ["history", "09-history"], ["settings", "10-settings"]]) { await js(`window.__olympusDev.go('${p}')`); await shot(n); }
  await js("window.__olympusDev.prove()"); await wait(1500); await shot("11-prove");
  await js("window.__olympusDev.go('send')"); await js("window.__olympusDev.review({ type: 'send', tokenKind: 'stable', amount: '1250.5', to: '0x' + 'b0'.repeat(20) })"); await shot("05-review");
  await js("window.__olympusDev.go('history')"); await js("window.__olympusDev.lastBundle()"); await shot("12-qr");
  await js("window.__olympusDev.go('vault')"); await js("window.__olympusDev.genesis()"); await wait(2500); await shot("14-busy");
  await new Promise((r) => { const t = setInterval(async () => { if (await js("!!document.querySelector('.qr-frame')")) { clearInterval(t); r(); } }, 1000); });
  await shot("15-genesis-qr");
  await js("window.__olympusDev.go('vault')"); await js("window.__olympusDev.lock()"); await shot("13-lock");
  app.exit(0);
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  harden(session.defaultSession);
  startWorker();
  createWindow();
  // Lock when the computer sleeps or the screen locks.
  const lockAll = () => { toWorker("lock", {}); win?.webContents.send("lock"); };
  powerMonitor.on("suspend", lockAll); powerMonitor.on("lock-screen", lockAll);
});
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on("window-all-closed", () => { worker?.terminate(); app.quit(); });
