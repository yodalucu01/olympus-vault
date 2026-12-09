// Offline unit tests: no chain needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { tmp, ROOT } from "./helpers.mjs";

process.env.OLYMPUS_DATA = tmp("unit");
for (const k of ["OLYMPUS_TOKEN", "OLYMPUS_HOLDER_MIN", "GITHUB_HOLDERS_TOKEN", "OLYMPUS_TRUST_PROXY", "OLYMPUS_AGENT_ALLOW_HOSTS", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete process.env[k];

test("src/core.mjs is an exact copy of the shared core", () => {
  const ours = readFileSync(join(ROOT, "src/core.mjs"), "utf8"), shared = join(ROOT, "../core/index.mjs");
  let theirs; try { theirs = readFileSync(shared, "utf8"); } catch { return; } // the package may be used on its own
  assert.equal(ours, theirs);
});

test("the browser frame reader decodes what the core encodes", async () => {
  const C = await import("../src/core.mjs");
  const B = await import("../public/frames.js");
  const obj = { type: "action", data: "0x" + "ab".repeat(3000), n: 7 };
  const frames = C.toFrames(obj).reverse();
  const col = B.frameCollector(); let r;
  for (const f of frames) r = col.add(f);
  assert.deepEqual(r.value, obj);
});

const ORIGINAL = ['v','a','n','t','y','x'].join('');
test("no mention of the original project's name anywhere in the package except the NOTICE / LICENSE credit", async () => {
  const { readdirSync, statSync } = await import("node:fs");
  const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? (["node_modules", ".git"].includes(f) ? [] : walk(p)) : [p]; });
  for (const f of walk(ROOT)) {
    if (/[\\/](NOTICE|LICENSE)$/.test(f)) continue;
    assert.ok(!readFileSync(f, "latin1").toLowerCase().includes(ORIGINAL), `${f} mentions the original name`);
  }
  assert.ok(readFileSync(join(ROOT, "NOTICE"), "utf8").toLowerCase().includes(`portions derived from ${ORIGINAL} (mit)`));
});

test("client address: forwarded headers only behind a trusted proxy (Olympus fix 5)", async () => {
  const { clientIp } = await import("../src/limits.mjs");
  const { CONFIG } = await import("../src/config.mjs");
  const req = { headers: { "x-real-ip": "6.6.6.6", "x-forwarded-for": "1.1.1.1, 7.7.7.7" }, socket: { remoteAddress: "10.0.0.5" } };
  CONFIG.trustProxy = false;
  assert.equal(clientIp(req), "10.0.0.5");
  CONFIG.trustProxy = true;
  assert.equal(clientIp(req), "6.6.6.6");
  assert.equal(clientIp({ ...req, headers: { "x-forwarded-for": "1.1.1.1, 7.7.7.7" } }), "7.7.7.7", "the hop our proxy added, not the client's claim");
  CONFIG.trustProxy = false;
});

test("lockout maps evict the oldest entries instead of being wiped (Olympus fix 5)", async () => {
  const { Limiter } = await import("../src/limits.mjs");
  const L = new Limiter({ max: 3, perMs: 60_000, cap: 100 });
  for (let i = 0; i < 3; i++) L.miss("attacker");
  assert.equal(L.blocked("attacker"), true);
  // flood the map with other keys: the attacker's lockout must survive as long as it is recent enough
  for (let i = 0; i < 99; i++) L.miss(`spoof-${i}`);
  assert.equal(L.blocked("attacker"), true);
  assert.equal(L.size, 100);
  L.miss("spoof-new");
  assert.equal(L.size, 100);
  assert.equal(L.map.has("attacker"), false, "only the single oldest key went");
  assert.equal(L.map.has("spoof-0"), true);
  assert.throws(() => { const M = new Limiter({ max: 1, perMs: 60_000 }); M.hit("a"); M.hit("a"); }, /too many/);
});

test("SSRF guard: private, loopback and link-local hosts are refused (Olympus fix 8)", async () => {
  const { isPrivateIp, safeFetch } = await import("../src/netguard.mjs");
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1"]) assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) assert.equal(isPrivateIp(ip), false, ip);
  const srv = createServer((_, res) => res.end("secret")).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const port = srv.address().port;
  try {
    await assert.rejects(safeFetch(`http://127.0.0.1:${port}/`), /private/);
    await assert.rejects(safeFetch(`http://localhost:${port}/`), /local name|private/);
    await assert.rejects(safeFetch(`http://[::1]:${port}/`), /private/);
    await assert.rejects(safeFetch("file:///etc/passwd"), /http/);
    // a public-looking name that resolves to loopback is refused at connect time (DNS can't swap it)
    await assert.rejects(safeFetch(`http://127.0.0.1.nip.io:${port}/`).catch((e) => { throw new Error(String(e.cause?.message || e.message)); }), /private|ENOTFOUND|EAI_AGAIN|fetch failed/);
    process.env.OLYMPUS_AGENT_ALLOW_HOSTS = `127.0.0.1:${port}`;
    const r = await safeFetch(`http://127.0.0.1:${port}/`);
    assert.equal(r.text(), "secret", "explicitly allowed hosts work");
  } finally { delete process.env.OLYMPUS_AGENT_ALLOW_HOSTS; srv.close(); }
});

test("holders gate stays closed unless OLYMPUS_HOLDER_MIN > 0 (Olympus fix 2)", async () => {
  process.env.OLYMPUS_TOKEN = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
  process.env.GITHUB_HOLDERS_TOKEN = "x";
  process.env.OLYMPUS_TOKEN_RPC = "http://127.0.0.1:9"; // never reached: the gate is closed before any read
  const H = await import("../src/holders.mjs");
  for (const min of [undefined, "0", "-5", "abc"]) {
    if (min === undefined) delete process.env.OLYMPUS_HOLDER_MIN; else process.env.OLYMPUS_HOLDER_MIN = min;
    assert.equal((await H.status()).open, false, `min ${min}`);
    await assert.rejects(H.claim({ github: "someone", wallet: "0x" + "11".repeat(20), ts: Date.now(), signature: "0x" }), /opens at launch/);
  }
  delete process.env.OLYMPUS_TOKEN; delete process.env.GITHUB_HOLDERS_TOKEN; delete process.env.OLYMPUS_HOLDER_MIN;
});

test("support bot: daily spend cap, per-client limits, conversation TTL, admin lockout (Olympus fix 6)", async () => {
  process.env.OLYMPUS_SUPPORT_DAILY_USD = "0.05";
  const S = await import("../src/support.mjs");
  let calls = 0;
  S._setClient({ beta: { messages: { create: async (req) => { calls++; assert.equal(req.model, "claude-opus-5-5"); return { stop_reason: "end_turn", content: [{ type: "text", text: "hello" }], usage: { input_tokens: 5000, output_tokens: 500 } }; } } } });
  // 5000 in * $4/M + 500 out * $20/M = $0.03 per answer
  assert.equal(S.costOf({ input_tokens: 5000, output_tokens: 500 }).toFixed(4), "0.0300");
  const c = S.start("1.1.1.1");
  assert.equal((await S.send("1.1.1.1", { id: c.id, token: c.token, text: "hi" })).messages.at(-1).text, "hello");
  assert.equal((await S.send("1.1.1.1", { id: c.id, token: c.token, text: "again" })).messages.at(-1).text, "hello");
  // $0.06 spent > $0.05 cap: no more model calls today, for anyone
  const c2 = S.start("2.2.2.2");
  const capped = await S.send("2.2.2.2", { id: c2.id, token: c2.token, text: "hi" });
  assert.match(capped.messages.at(-1).text, /all it can for today/);
  assert.equal(calls, 2);
  // per-client start limit
  for (let i = 0; i < 8; i++) S.start("3.3.3.3");
  assert.throws(() => S.start("3.3.3.3"), /too many/);
  // TTL: old conversations are deleted
  const D = S._data();
  D.convs[c.id].updated = Date.now() - 31 * 86_400_000;
  assert.ok(S.cleanup() >= 1);
  assert.equal(D.convs[c.id], undefined);
  assert.throws(() => S.poll("1.1.1.1", { id: c.id, token: c.token }), /not found/);
  // admin: wrong passwords lock the client out before scrypt runs again
  const { scryptSync, randomBytes } = await import("node:crypto");
  const salt = randomBytes(16);
  process.env.OLYMPUS_ADMIN_HASH = `${salt.toString("hex")}:${scryptSync("the right password", salt, 32).toString("hex")}`;
  S.checkAdmin("Bearer the right password", "9.9.9.9");
  for (let i = 0; i < 5; i++) assert.throws(() => S.checkAdmin("Bearer wrong", "8.8.8.8"), /not allowed/);
  assert.throws(() => S.checkAdmin("Bearer the right password", "8.8.8.8"), /too many/);
  S.checkAdmin("Bearer the right password", "9.9.9.9");
});

test("guardian rules are dollar amounts and saving rules re-arms a tripped guardian (Olympus fix 4)", async () => {
  const { usdToMicro, microToUsd, toMicroUsd } = await import("../src/prices.mjs");
  assert.equal(usdToMicro("12.5"), 12_500_000n);
  assert.equal(microToUsd(12_500_000n), "12.5");
  assert.equal(toMicroUsd(50_000_000_000_000_000n, 18, 3000), 150_000_000n);
  assert.throws(() => usdToMicro("1e5"));
  const G = await import("../src/guardian.mjs");
  const { store } = await import("../src/store.mjs");
  const v = "0x" + "22".repeat(20);
  G.watch(v, { maxSingle: "100" }, 4663);
  store("guardian.json").update((d) => { const k = Object.keys(d.vaults)[0]; d.vaults[k].tripped = true; });
  const s = G.watch(v, { maxSingle: "200" }, 4663);
  assert.equal(s.tripped, false);
  assert.equal(s.events[0].kind, "rearmed");
  assert.throws(() => G.watch(v, { maxSingle: "lots" }, 4663), /dollar/);
});

test("agents: updates are validated and x402 agents need a per-invoice maximum", async () => {
  process.env.OLYMPUS_REQUIRE_PLAN = "0";
  const A = await import("../src/agents.mjs");
  const v = "0x" + "33".repeat(20);
  await assert.rejects(A.createAgent({ kind: "x402", vault: v, chain: 4663 }), /maxPerInvoice/);
  await assert.rejects(A.createAgent({ kind: "scheduled", vault: v, chain: 4663, to: "nope", amount: "1", everySeconds: 3600 }), /address/);
  const a = await A.createAgent({ kind: "scheduled", vault: v, chain: 4663, to: "0x" + "44".repeat(20), amount: "1000000", everySeconds: 3600 });
  assert.equal(a.key, undefined);
  assert.throws(() => A.updateAgent(a.id, { to: "0xnot" }), /address/);
  assert.throws(() => A.updateAgent(a.id, { amount: "-1" }), /positive/);
  assert.throws(() => A.updateAgent(a.id, { everySeconds: 1 }), /at least 60/);
  assert.equal(A.updateAgent(a.id, { paused: true }).paused, true);
  await assert.rejects(A.agentFetch(a.id, "https://example.com", { max: "1" }), /not an x402 agent/);
  delete process.env.OLYMPUS_REQUIRE_PLAN;
});

test("static files are served from public/ on every platform, and nothing outside it", async () => {
  const { startServer } = await import("../src/server.mjs");
  const s = startServer({ port: 0, loops: false });
  await new Promise((r) => s.server.once("listening", r));
  const port = s.server.address().port, base = `http://127.0.0.1:${port}`;
  try {
    assert.equal((await fetch(base + "/")).status, 200);
    assert.match(await (await fetch(base + "/")).text(), /Olympus Companion/);
    assert.equal((await fetch(base + "/logo.svg")).headers.get("content-type"), "image/svg+xml");
    assert.equal((await fetch(base + "/%2e%2e/package.json")).status, 404);
    assert.equal((await fetch(base + "/..%5cpackage.json")).status, 404);
  } finally { await s.close(); }
});

test("owner panel: only an owner wallet's own signature opens it, once per nonce", async () => {
  const { ethers } = await import("ethers");
  const owner = ethers.Wallet.createRandom(), other = ethers.Wallet.createRandom();
  process.env.OLYMPUS_OWNER_WALLETS = owner.address;
  const S = await import("../src/studio.mjs");
  // the owner signs in and gets a session the panel accepts
  let n = S.authNonce(owner.address);
  const r = S.authVerify(owner.address, n.nonce, await owner.signMessage(n.message));
  assert.ok(S.sessionOk(r.token));
  // the same nonce can't be used twice
  await assert.rejects(async () => S.authVerify(owner.address, n.nonce, await owner.signMessage(n.message)), /expired/);
  // another wallet signing for itself is not the owner
  n = S.authNonce(other.address);
  await assert.rejects(async () => S.authVerify(other.address, n.nonce, await other.signMessage(n.message)), /not the owner/);
  // another wallet can't sign for the owner's address
  n = S.authNonce(owner.address);
  await assert.rejects(async () => S.authVerify(owner.address, n.nonce, await other.signMessage(n.message)), /does not match/);
  // made-up tokens and an emptied owner list close the panel
  assert.equal(S.sessionOk("s." + "0".repeat(64)), false);
  process.env.OLYMPUS_OWNER_WALLETS = "";
  assert.equal(S.sessionOk(r.token), false);
  assert.throws(() => S.authNonce(owner.address), /No owner wallet/);
  delete process.env.OLYMPUS_OWNER_WALLETS;
});
