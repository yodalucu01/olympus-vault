// Olympus Companion: the online half. Serves the dashboard and an API on localhost.
// It never holds the vault's keys: it relays what the offline vault signed, runs agents inside their allowances,
// and runs the guardian. In hosted mode (OLYMPUS_HOSTED=1) it serves only the public hosted services.
import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { privateKeyToAccount } from "viem/accounts";
import { CONFIG, SITE, TOKEN_SYMBOL } from "./config.mjs";
import { pub, vaultStatus, deployVault, submit, remaining, decodeVault, nistSetup, isOlympusVault } from "./chain.mjs";
import { listAgents, createAgent, updateAgent, tick, agentFetch } from "./agents.mjs";
import { watch, guardianState, scan } from "./guardian.mjs";
import { noteRelayed } from "./relayed.mjs";
import { keysOf, remember, register, verifyBundle, forVault, chainOfVault, checkGenesis, describe } from "./vaultkeys.mjs";
import { CHAINS, HOME, onChain, supported, stableOf, stablesOf } from "./chains.mjs";
import { frameCollector, toFrames, sealSync } from "./core.mjs";
import { clientIp, Limiter } from "./limits.mjs";
import { store } from "./store.mjs";
import { allowPrefix } from "./netguard.mjs";

// Olympus fix: fileURLToPath, so the dashboard is served on Windows too (URL.pathname gives "/C:/...").
const PUBLIC = fileURLToPath(new URL("../public/", import.meta.url));
const MIME = { ".mjs": "text/javascript", ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
const chainParam = (req) => new URL(req.url, "http://x").searchParams.get("chain");
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const holderLimit = new Limiter({ max: 8, perMs: 600_000, message: "too many tries; wait ten minutes" });
// Read-only chain relay for the site: some ISPs block the Robinhood RPC domain, so the subscribe page reads through here.
// Only three read methods, only the plans contract and USDG, small payloads, rate limited per visitor.
const chainLimit = new Limiter({ max: 90, perMs: 60_000, message: "too many chain reads; wait a minute" });
async function chainRead(b) {
  const { PLANS } = await import("./hosted.mjs");
  const method = b && b.method, p = Array.isArray(b && b.params) ? b.params : [];
  const hex = (v, max) => typeof v === "string" && /^0x[0-9a-fA-F]*$/.test(v) && v.length <= max;
  let params;
  if (method === "eth_chainId") params = [];
  else if (method === "eth_getTransactionReceipt" && hex(p[0], 66) && p[0].length === 66) params = [p[0]];
  else if (method === "eth_call" && p[0] && typeof p[0] === "object" && hex(p[0].data, 2 + 4 * 2 + 64 * 4)) {
    const to = String(p[0].to || "").toLowerCase(), ok = [PLANS(), CONFIG.usdg].filter(Boolean).map(a => a.toLowerCase());
    if (!ok.includes(to)) throw Object.assign(new Error("address not allowed"), { status: 400 });
    params = [{ to, data: p[0].data }, "latest"];
  } else throw Object.assign(new Error("method not allowed"), { status: 400 });
  const r = await fetch(CONFIG.rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(15000) });
  const j = await r.json();
  return j.error ? { jsonrpc: "2.0", id: 1, error: { message: String(j.error.message || "rpc error").slice(0, 200) } } : { jsonrpc: "2.0", id: 1, result: j.result };
}

// ---------------------------------------------------------------- local auth token
// Olympus fix: every state-changing local route needs this token (header x-olympus-token). It is made once, kept in
// <data>/local-token (0600), and handed to the dashboard in the URL fragment printed at start (`olympus token`).
const TOKEN_FILE = join(CONFIG.dataDir, "local-token");
export function localToken() {
  if (!existsSync(TOKEN_FILE)) writeFileSync(TOKEN_FILE, randomBytes(24).toString("hex"), { mode: 0o600 });
  return readFileSync(TOKEN_FILE, "utf8").trim();
}
const digest = (x) => createHash("sha256").update(String(x)).digest();
const sameSecret = (a, b) => timingSafeEqual(digest(a), digest(b));

function payloadFrom(body) {
  if (body.bundle) return body.bundle;
  if (body.genesis) return body.genesis;
  if (Array.isArray(body.frames)) {
    const col = frameCollector(); let r = null;
    for (const f of body.frames) r = col.add(f);
    if (!r?.done) throw new Error(`incomplete: ${r?.have ?? 0} of ${r?.total ?? "?"} frames`);
    return r.value;
  }
  throw new Error("send { bundle }, { genesis } or { frames: [...] }");
}

// ---------------------------------------------------------------- studio gate
// owner only: a session from signing in with an owner wallet, or the key in <data>/studio/secrets.json (or OLYMPUS_STUDIO_KEY);
// 10 wrong keys or signatures lock a client out for 10 minutes
const studioMisses = new Limiter({ max: 10, perMs: 600_000, cap: 5000, message: "Too many wrong keys. Wait 10 minutes." });
async function studioGate(req) {
  const S = await import("./studio.mjs"), who = clientIp(req);
  if (studioMisses.blocked(who)) throw Object.assign(new Error(studioMisses.message), { status: 429 });
  const k = String(req.headers["x-studio-key"] || "");
  if (!S.sessionOk(k) && !sameSecret(k, S.STUDIO_KEY)) {
    if (/^s\.[0-9a-f]{64}$/.test(k)) throw Object.assign(new Error("Your session ended. Connect the wallet again."), { status: 401 });
    studioMisses.miss(who); throw Object.assign(new Error("Wrong studio key."), { status: 401 });
  }
  return S;
}

// ---------------------------------------------------------------- demo x402 API
// A paid API for trying x402 agents: costs OLYMPUS_DEMO_PRICE (default 0.25 of the configured network's stablecoin).
// Olympus fix: the payment is accepted only from an AgentPaid event emitted by a contract that runs the OlympusVault
// code (or is listed in OLYMPUS_DEMO_VAULTS), in the expected stablecoin, for at least the price, to payTo, with the
// memo of an invoice this server issued and nobody used yet; each invoice and each transaction pays for one call.
const DEMO_PRICE = () => BigInt(process.env.OLYMPUS_DEMO_PRICE || "250000");
// issued invoices survive a restart (Olympus fix: an agent paying across a restart is not left with an unknown invoice)
const issuedStore = store("demo-issued.json", {});
const issued = new Map(Object.entries(issuedStore.read()).filter(([, exp]) => exp > Date.now()));
const saveIssued = () => issuedStore.write(Object.fromEntries(issued));
const demoUsed = store("demo-used.json", { tx: [], invoices: [] });
const demoPayee = () => process.env.OLYMPUS_DEMO_PAYEE || (CONFIG.relayerKey && privateKeyToAccount(CONFIG.relayerKey).address);
async function demoPremium(req) {
  const payTo = demoPayee();
  if (!payTo) throw new Error("the demo needs OLYMPUS_DEMO_PAYEE or a relayer key");
  const asset = stableOf(CONFIG.chainId), now = Date.now();
  for (const [k, exp] of issued) if (exp < now) issued.delete(k);
  const p = req.headers["x-payment"];
  if (p) {
    const [invoice, tx] = String(p).split(":");
    const why = await onChain(CONFIG.chainId, () => checkDemoPayment(invoice, tx, payTo, asset));
    if (why === true) return { ok: true, data: "premium answer, paid on chain", tx };
    return { $status: 402, error: why, ...invoiceFor(payTo, asset) };
  }
  return { $status: 402, ...invoiceFor(payTo, asset) };
}
function invoiceFor(payTo, asset) {
  const invoice = `inv-${randomBytes(8).toString("hex")}`;
  issued.set(invoice, Date.now() + 15 * 60_000);
  while (issued.size > 10_000) issued.delete(issued.keys().next().value);
  saveIssued();
  return { payTo, amount: DEMO_PRICE().toString(), asset, invoice, chainId: CONFIG.chainId };
}
async function checkDemoPayment(invoice, tx, payTo, asset) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(tx || "")) return "X-PAYMENT must be <invoice>:<tx hash>";
  if (!issued.has(invoice)) return "unknown or expired invoice";
  const used = demoUsed.read();
  if (used.tx.includes(tx.toLowerCase()) || used.invoices.includes(invoice)) return "this payment was already used";
  const r = await pub.getTransactionReceipt({ hash: tx }).catch(() => null);
  if (!r || r.status !== "success") return "payment transaction not found or failed";
  const allow = String(process.env.OLYMPUS_DEMO_VAULTS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const l of r.logs) {
    let e; try { e = decodeVault(l); } catch { continue; }
    if (e.eventName !== "AgentPaid") continue;
    if (e.args.to.toLowerCase() !== payTo.toLowerCase() || e.args.token.toLowerCase() !== asset.toLowerCase() || e.args.amount < DEMO_PRICE()) continue;
    if (Buffer.from(e.args.memo.slice(2), "hex").toString().replace(/\0+$/, "") !== invoice) continue;
    if (!allow.includes(l.address.toLowerCase()) && !(await isOlympusVault(l.address))) continue;
    // one use only, recorded before answering
    const fresh = demoUsed.update((d) => {
      if (d.tx.includes(tx.toLowerCase()) || d.invoices.includes(invoice)) return false;
      d.tx.push(tx.toLowerCase()); d.invoices.push(invoice); d.tx = d.tx.slice(-20000); d.invoices = d.invoices.slice(-20000); return true;
    });
    if (!fresh) return "this payment was already used";
    issued.delete(invoice); saveIssued();
    return true;
  }
  return "no matching payment from an Olympus vault in that transaction";
}

// ---------------------------------------------------------------- routes
// [method, path, handler, flags]; flags.local: needs the local token for every method but GET
const local = { local: true };
const routes = [
  // public: the token the site shows in its top bar (CA, ticker, buy link, burns)
  ["GET", /^\/api\/token$/, async () => (await import("./studio.mjs")).publicView()],
  ["POST", /^\/api\/studio\/nonce$/, async (_, b, req) => { const S = await import("./studio.mjs"), who = clientIp(req); if (studioMisses.blocked(who)) throw Object.assign(new Error(studioMisses.message), { status: 429 }); return S.authNonce(b.wallet); }],
  ["POST", /^\/api\/studio\/verify$/, async (_, b, req) => {
    const S = await import("./studio.mjs"), who = clientIp(req);
    if (studioMisses.blocked(who)) throw Object.assign(new Error(studioMisses.message), { status: 429 });
    try { return S.authVerify(b.wallet, b.nonce, b.signature); } catch (e) { studioMisses.miss(who); throw Object.assign(e, { status: 401 }); }
  }],
  ["GET", /^\/api\/studio\/status$/, async (_, __, req) => (await studioGate(req)).status()],
  ["POST", /^\/api\/studio\/token$/, async (_, b, req) => (await studioGate(req)).saveToken(b)],
  ["POST", /^\/api\/studio\/wallet$/, async (_, b, req) => (await studioGate(req)).saveKey(b.privateKey || "", b.passphrase)],
  ["DELETE", /^\/api\/studio\/wallet$/, async (_, __, req) => (await studioGate(req)).removeKey()],
  ["GET", /^\/api\/studio\/launch$/, async (_, __, req) => { await studioGate(req); return (await import("./launchpanel.mjs")).status(); }],
  ["POST", /^\/api\/studio\/launch\/txs$/, async (_, b, req) => { await studioGate(req); return (await import("./launchpanel.mjs")).ownerTxs(b.wallet); }],
  ["POST", /^\/api\/studio\/launch\/record$/, async (_, b, req) => { await studioGate(req); return (await import("./launchpanel.mjs")).recordOwnerTx(b.id, b.hash); }],
  ["POST", /^\/api\/studio\/launch\/start$/, async (_, __, req) => { await studioGate(req); return (await import("./launchpanel.mjs")).start(); }],
  ["GET", /^\/api\/studio\/deploy$/, async (_, __, req) => (await studioGate(req)).deployView()],
  ["POST", /^\/api\/studio\/owner-quote$/, async (_, b, req) => (await studioGate(req)).ownerBuyQuote(b.usd, b.wallet)],
  ["POST", /^\/api\/studio\/owner-devburn$/, async (_, b, req) => (await studioGate(req)).ownerDevBurnTx(b.wallet)],
  ["POST", /^\/api\/studio\/owner-record$/, async (_, b, req) => (await studioGate(req)).ownerRecord(b.hash)],
  ["POST", /^\/api\/studio\/buyback$/, async (_, b, req) => (await studioGate(req)).buyback(b.usd, b.passphrase)],
  ["POST", /^\/api\/studio\/supply$/, async (_, b, req) => (await studioGate(req)).burnSupply(b.usd, b.passphrase)],
  ["POST", /^\/api\/studio\/burn-held$/, async (_, b, req) => (await studioGate(req)).burnHeld(b.passphrase)],
  ["GET", /^\/api\/config$/, async () => ({
    chainId: CONFIG.chainId, live: HOME, site: SITE, tokenSymbol: TOKEN_SYMBOL,
    networks: Object.entries(CHAINS).map(([id, c]) => ({ id: Number(id), name: c.name, native: c.native, explorer: c.explorer, assets: c.assets })),
    stable: stablesOf(CONFIG.chainId)[0],
    relayer: CONFIG.relayerKey ? privateKeyToAccount(CONFIG.relayerKey).address : null,
    guardian: CONFIG.guardianKey ? privateKeyToAccount(CONFIG.guardianKey).address : null,
    block: Number(await pub.getBlockNumber().catch(() => 0n)),
  })],
  ["GET", /^\/api\/vault\/(0x[0-9a-fA-F]{40})$/, async (m, _, req) => forVault(m[1], chainParam(req), () => vaultStatus(m[1]))],
  // what the offline vault scans to catch up: its counters as animated-QR frames, sealed to its ML-KEM-768 key
  ["GET", /^\/api\/vault\/(0x[0-9a-fA-F]{40})\/sync$/, async (m, _, req) => {
    const chain = chainOfVault(m[1], chainParam(req));
    const s = await onChain(chain, () => vaultStatus(m[1]));
    // everything the app shows or checks: network, balances, guardian, NIST readiness, and a timestamp so an older status is refused
    const block = Number(await onChain(chain, () => pub.getBlockNumber()).catch(() => 0n));
    const view = { vault: s.vault, chain, chain_id: chain, nonce: s.nonce, chain_used: s.chain_used, next_leaf: s.next_leaf, mode: s.mode, epoch: s.epoch,
      guardian: s.guardian, evacuate_to: s.evacuateTo, nist_ready: !!s.nistReady, time: Math.floor(Date.now() / 1000), block,
      balances: [{ symbol: s.native.symbol, address: null, decimals: 18, amount: s.native.balance }, { symbol: s.stable.symbol, address: s.stable.address, decimals: s.stable.decimals, amount: s.stable.balance }] };
    const kem = keysOf(m[1], chain)?.kem;
    const payload = kem ? sealSync(view, kem, new Uint8Array(randomBytes(24))) : { type: "sync", ...view };
    return { view, encrypted: !!kem, frames: toFrames(payload) };
  }],
  ["POST", /^\/api\/deploy$/, async (_, b) => {
    const g = payloadFrom(b);
    if (g?.type !== "genesis" || !g.identity || !g.chain_head || !g.wots_root) throw new Error("genesis data missing (scan it from the vault app)");
    // the guardian and the cold address come from the signed genesis, never from this request,
    // on the network the vault signed for in its genesis
    const chain = supported(g.chain_id);
    const fixed = checkGenesis(g, chain);
    const r = await onChain(chain, () => deployVault(g, fixed));
    remember(r.vault, g);
    log(`deployed vault ${r.vault} on ${CHAINS[chain]?.name || chain}`);
    return { ...r, ...fixed, chain };
  }, local],
  // a companion that did not deploy the vault learns its keys by scanning the deploy QR once
  ["POST", /^\/api\/identity\/(0x[0-9a-fA-F]{40})$/, async (m, b) => { await register(m[1], payloadFrom(b)); return { ok: true, vault: m[1] }; }, local],
  // NIST mode: put the vault's ML-DSA-65 key data on chain and bind it (gas only; the owner then signs the switch)
  ["POST", /^\/api\/vault\/(0x[0-9a-fA-F]{40})\/nist$/, async (m, b, req) => {
    const chain = chainOfVault(m[1], b.chain ?? chainParam(req));
    const k = keysOf(m[1], chain);
    if (!k?.dsa) throw new Error("this companion doesn't know the vault's keys yet: scan its deploy QR once");
    const r = await onChain(chain, () => nistSetup(m[1], k.dsa, log));
    log(`NIST mode ready for ${m[1]}: key data ${r.dataA} / ${r.dataB}`);
    return { ...r, chain };
  }, local],
  ["POST", /^\/api\/submit$/, async (_, b) => {
    const bundle = payloadFrom(b);
    // put on chain on the network it was signed for (the chain id is inside the signed hash, so it can't be moved)
    const chain = supported(bundle.chain);
    const identity = await verifyBundle(bundle);
    const description = describe(bundle);
    noteRelayed(bundle.vault, bundle.action_hash, chain);
    const r = await onChain(chain, () => submit(bundle, log));
    log(`relayed nonce ${bundle.nonce} (${description}): ${r.ok ? "done" : "proof spent, action failed"}`);
    return { ...r, identity, description };
  }, local],
  ["GET", /^\/api\/agents$/, async () => Promise.all(listAgents().map(async (a) => ({ ...a, remaining: await onChain(a.chain ?? CONFIG.chainId, () => remaining(a.vault, a.address)).catch(() => null) })))],
  ["POST", /^\/api\/agents$/, async (_, b) => createAgent(b), local],
  ["PATCH", /^\/api\/agents\/([\w-]+)$/, async (m, b) => updateAgent(m[1], b), local],
  ["POST", /^\/api\/agents\/([\w-]+)\/fetch$/, async (m, b) => {
    const r = await agentFetch(m[1], b.url, { max: b.max, method: b.method === "POST" ? "POST" : "GET", body: b.body });
    return { status: r.status, paid: r.paid, body: r.body.slice(0, 2000) };
  }, local],
  ["GET", /^\/api\/guardian\/(0x[0-9a-fA-F]{40})$/, async (m, _, req) => guardianState(m[1], chainOfVault(m[1], chainParam(req)))],
  ["POST", /^\/api\/guardian\/(0x[0-9a-fA-F]{40})$/, async (m, b, req) => { const c = chainOfVault(m[1], b.chain ?? chainParam(req)); await (await import("./hosted.mjs")).requirePro(m[1], c); return watch(m[1], b, c); }, local],
  // holder access to the private GitHub repos: sign with a holding wallet, get invited
  ["GET", /^\/api\/holders\/status$/, async () => (await import("./holders.mjs")).status()],
  ["POST", /^\/api\/holders\/claim$/, async (_, b, req) => { holderLimit.hit(clientIp(req)); return (await import("./holders.mjs")).claim(b); }],
  // support chat: visitors talk to the assistant, then to the team; the team answers from the admin inbox
  ["POST", /^\/api\/support\/start$/, async (_, b, req) => (await import("./support.mjs")).start(clientIp(req))],
  ["POST", /^\/api\/support\/send$/, async (_, b, req) => (await import("./support.mjs")).send(clientIp(req), b)],
  ["POST", /^\/api\/support\/human$/, async (_, b, req) => (await import("./support.mjs")).human(clientIp(req), b)],
  ["POST", /^\/api\/support\/poll$/, async (_, b, req) => (await import("./support.mjs")).poll(clientIp(req), b)],
  ["GET", /^\/api\/support\/admin\/list$/, async (_, __, req) => { const s = await import("./support.mjs"); s.checkAdmin(req.headers.authorization, clientIp(req)); return { stats: s.adminStats(), list: s.adminList() }; }],
  ["GET", /^\/api\/support\/admin\/c\/([0-9a-f]{12})$/, async (m, __, req) => { const s = await import("./support.mjs"); s.checkAdmin(req.headers.authorization, clientIp(req)); return s.adminGet(m[1]); }],
  ["POST", /^\/api\/support\/admin\/c\/([0-9a-f]{12})\/reply$/, async (m, b, req) => { const s = await import("./support.mjs"); s.checkAdmin(req.headers.authorization, clientIp(req)); return s.adminReply(m[1], b.text); }],
  ["POST", /^\/api\/support\/admin\/c\/([0-9a-f]{12})\/close$/, async (m, b, req) => { const s = await import("./support.mjs"); s.checkAdmin(req.headers.authorization, clientIp(req)); return s.adminClose(m[1]); }],
  // hosted Guardian (Guardian Pro): status is public, rules need a signature from the vault's cold address
  ["GET", /^\/api\/hosted\/(0x[0-9a-fA-F]{40})$/, async (m, _, req) => (await import("./hosted.mjs")).status(m[1], chainParam(req))],
  ["POST", /^\/api\/hosted\/rules$/, async (_, b) => (await import("./hosted.mjs")).setRules(b)],
  ["POST", /^\/api\/chain$/, async (_, b, req) => { chainLimit.hit(clientIp(req)); return chainRead(b); }],
  ["GET", /^\/api\/hosted$/, async () => { const h = await import("./hosted.mjs"); return { guardian: h.hostedGuardian(), plans: h.PLANS() }; }],
  ["GET", /^\/demo\/premium$/, async (_, __, req) => demoPremium(req)],
];

const HOSTED_PREFIXES = ["/api/hosted", "/api/support", "/api/holders", "/api/studio/", "/api/chain"];
const localHost = (port) => new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);

export function startServer({ port = CONFIG.port, host = CONFIG.host, loops = true } = {}) {
  const token = localToken();
  const hosts = localHost(port);
  for (const h of String(process.env.OLYMPUS_ALLOWED_HOSTS || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) hosts.add(h);
  const origins = new Set([...hosts].flatMap((h) => [`http://${h}`, `https://${h}`]));
  if (process.env.OLYMPUS_ALLOWED_ORIGIN) origins.add(process.env.OLYMPUS_ALLOWED_ORIGIN);
  if (CONFIG.hosted) origins.add(new URL(SITE).origin);

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const hdr = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
    // DNS rebinding: a local companion only answers requests addressed to this machine
    if (!CONFIG.hosted || process.env.OLYMPUS_ALLOWED_HOSTS) {
      if (!hosts.has(String(req.headers.host || "").toLowerCase())) { res.writeHead(421, hdr).end("wrong host"); return; }
    }
    // the API only answers this machine's own pages (cross-site requests from browsers are refused)
    const origin = req.headers.origin;
    if (origin && !origins.has(origin)) { res.writeHead(403, hdr).end(); return; }
    // hosted mode serves only the hosted services: no relaying, agents or deployments for strangers
    if (CONFIG.hosted && !HOSTED_PREFIXES.some((p) => url.pathname.startsWith(p)) && url.pathname !== "/api/token" && url.pathname !== "/studio" && url.pathname !== "/studio.js" && url.pathname !== "/logo.svg") { res.writeHead(404, hdr).end("not found"); return; }
    // the owner's studio page: never indexed, never framed
    if (url.pathname === "/studio" && req.method === "GET") {
      res.writeHead(200, { ...hdr, "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", "x-robots-tag": "noindex", "x-frame-options": "DENY" }).end(readFileSync(join(PUBLIC, "studio.html")));
      return;
    }
    // its script lives in a file of its own: the site's CSP allows scripts from 'self' only
    if (url.pathname === "/studio.js" && req.method === "GET") {
      res.writeHead(200, { ...hdr, "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", "x-robots-tag": "noindex" }).end(readFileSync(join(PUBLIC, "studio.js")));
      return;
    }
    for (const [method, re, fn, flags] of routes) {
      const m = url.pathname.match(re);
      if (!m || req.method !== method) continue;
      if (flags?.local && method !== "GET" && !sameSecret(req.headers["x-olympus-token"] || "", token)) {
        res.writeHead(401, { ...hdr, "content-type": "application/json" }).end(JSON.stringify({ error: "missing or wrong local token: open the dashboard from the link `olympus token` prints" }));
        return;
      }
      let body = {};
      if (method !== "GET") {
        // a strict-mode bundle (one-time signature + Merkle path + ML-DSA) is 18-31 KB; 256 KB leaves room and still caps abuse
        const chunks = []; let size = 0, tooLarge = false;
        for await (const c of req) { size += c.length; if (size > 262144) { tooLarge = true; break; } chunks.push(c); }
        if (tooLarge) { res.writeHead(413, { ...hdr, "content-type": "application/json", connection: "close" }).end(JSON.stringify({ error: "request too large" })); req.destroy(); return; }
        try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}; } catch { body = {}; }
        if (!body || typeof body !== "object") body = {};
      }
      try {
        const out = await fn(m, body, req);
        const status = out?.$status || 200;
        if (out?.$status) delete out.$status;
        res.writeHead(status, { ...hdr, "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(out ?? null, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
      } catch (e) {
        res.writeHead(e.status || 400, { ...hdr, "content-type": "application/json" }).end(JSON.stringify({ error: e.shortMessage || e.message }));
      }
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(404, hdr).end("not found"); return; }
    const file = resolve(PUBLIC, "." + (url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname)));
    if (file.startsWith(PUBLIC.endsWith(sep) ? PUBLIC : PUBLIC + sep) && existsSync(file) && statSync(file).isFile()) {
      const html = extname(file) === ".html";
      res.writeHead(200, { ...hdr, "content-type": MIME[extname(file)] || "application/octet-stream", ...(html ? { "x-frame-options": "DENY", "cache-control": "no-cache" } : {}) }).end(readFileSync(file));
    } else res.writeHead(404, hdr).end("not found");
  });

  const timers = new Map();
  let stopped = false;
  server.on("error", (e) => { console.error(e.code === "EADDRINUSE" ? `port ${port} is already in use (another companion running?)` : e.message); process.exit(1); });
  server.listen(port, host, () => {
    const p = server.address().port;
    for (const h of localHost(p)) { hosts.add(h); origins.add(`http://${h}`); }
    allowPrefix(`http://127.0.0.1:${p}/demo/`); // agents may pay this companion's own demo API
    log(`Olympus Companion on http://${host}:${p} (chain ${CONFIG.chainId}${CONFIG.hosted ? ", hosted mode" : ""})`);
    if (!CONFIG.hosted) log(`Dashboard: http://127.0.0.1:${p}/#token=${token}`);
  });
  if (loops) {
    // Olympus fix: passes never overlap (a slow pass used to run next to the next one, both reading the same old
    // state, so one breach could fire several evacuations); the next pass starts pollMs after the last one ended
    const loop = (fn, name) => {
      const run = async () => {
        try { await fn(log); } catch (e) { log(`${name}: ${e.shortMessage || e.message}`); }
        if (!stopped) timers.set(name, setTimeout(run, CONFIG.pollMs));
      };
      timers.set(name, setTimeout(run, CONFIG.pollMs));
    };
    if (!CONFIG.hosted) loop(tick, "agents");
    if (CONFIG.guardianKey) loop(scan, "guardian");
    // hosted: the holders re-check loop (it only runs once the token and GitHub token are set)
    if (CONFIG.hosted) import("./holders.mjs").then((h) => h.startRecheck()).catch((e) => log("holders:", e.message));
  }
  return { server, token, close: () => { stopped = true; timers.forEach(clearTimeout); return new Promise((r) => server.close(r)); } };
}
