// End to end against a local Hardhat node: genesis -> deploy, FAST / STRICT / NIST relays, NIST setup, agents and a
// paid x402 call, the guardian, hosted rules, holders and the studio wallet. Fully offline.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { parseAbi, toEventSelector, encodeAbiParameters, pad, stringToHex, parseEther } from "viem";
import * as C from "../src/core.mjs";
import { startNode, deploy, send, startCompanion, cli, until, sleep, tmp, artifact, ACC, KEYS } from "./helpers.mjs";

const NODE_PORT = 8549, APP_PORT = 5995;
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function mint(address,uint256)", "function approve(address,uint256) returns (bool)", "function transfer(address,uint256) returns (bool)"]);
const VAULT = JSON.parse(readFileSync(new URL("../abi/OlympusVault.json", import.meta.url))).abi;
const PLANS_ABI = parseAbi(["function subscribe(address vault, uint8 plan, bool yearly, uint256 periods) returns (uint64)"]);
let node, app, env, usdg, plans, mnemonic, st, vault;
const relayer = ACC[1], guardian = ACC[2], cold = ACC[3], payee = ACC[5];
const bal = (token, who) => node.pub.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who] });
const mint = (token, to, v) => send(node, 0, { address: token, abi: ERC20, functionName: "mint", args: [to, v] });
const sign = (kind, data) => C.signAction(mnemonic, st, { kind, data });
async function relay(bundle) {
  const r = await app.api("/api/submit", { bundle });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, true, "the action itself ran");
  return r.json;
}

before(async () => {
  node = await startNode(NODE_PORT);
  usdg = await deploy(node, 0, artifact("test/Mocks.sol/MockUSDG.json"));
  plans = await deploy(node, 0, artifact("OlympusPlans.sol/OlympusPlans.json"), [usdg, ACC[0].address]);
  env = {
    OLYMPUS_DATA: tmp("app"), OLYMPUS_RPC: node.rpc, OLYMPUS_CHAIN_ID: "31337", OLYMPUS_USDG: usdg,
    OLYMPUS_RELAYER_KEY: KEYS[1], OLYMPUS_GUARDIAN_KEY: KEYS[2], OLYMPUS_POLL_MS: "400",
    OLYMPUS_PLANS: plans, OLYMPUS_PLANS_CHAIN: "31337", OLYMPUS_PLANS_FROM: "0", OLYMPUS_NATIVE_USD: "3000",
    OLYMPUS_DEMO_PAYEE: payee.address,
  };
  app = await startCompanion(env, APP_PORT);
  mnemonic = C.newMnemonic();
  st = C.newVaultState({ mnemonic, chainId: 31337, mode: 0, chainLen: 16, wotsHeight: 3, guardian: guardian.address, evacuateTo: cold.address });
});
after(() => { if (process.env.OLYMPUS_TEST_LOG) console.log(app?.log()); app?.stop(); node?.stop(); });

test("local API: token, host and origin checks (Olympus fix 7)", async () => {
  const noTok = await app.api("/api/deploy", { genesis: {} }, { auth: false });
  assert.equal(noTok.status, 401);
  const badTok = await app.api("/api/agents", { kind: "x402" }, { auth: false, headers: { "x-olympus-token": "nope" } });
  assert.equal(badTok.status, 401);
  const rebind = await app.api("/api/config", null, { headers: { host: "evil.example:5995" } });
  assert.equal(rebind.status, 421);
  const cross = await app.api("/api/config", null, { headers: { origin: "https://evil.example" } });
  assert.equal(cross.status, 403);
  const ok = await app.api("/api/config");
  assert.equal(ok.status, 200);
  assert.equal(ok.json.relayer, relayer.address);
});

test("genesis -> /api/deploy -> vault deployed", async () => {
  const genesis = C.makeGenesis(mnemonic, st);
  // sent as QR frames, the way the dashboard's scanner hands them over
  const r = await app.api("/api/deploy", { frames: C.toFrames(genesis) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  vault = r.json.vault; st.vault = vault;
  assert.ok((await node.pub.getCode({ address: vault })).length > 1000);
  assert.equal(r.json.guardian, guardian.address);
  assert.equal(r.json.evacuateTo, cold.address);
  const s = await app.api(`/api/vault/${vault}`);
  assert.equal(s.json.identity, genesis.identity);
  assert.equal(s.json.mode, 0);
  // a tampered genesis is refused
  const bad = await app.api("/api/deploy", { genesis: { ...genesis, evacuate_to: ACC[6].address } });
  assert.equal(bad.status, 400);
  // the sync QR is sealed to the vault's ML-KEM key and opens with the seed
  const sync = await app.api(`/api/vault/${vault}/sync`);
  assert.equal(sync.json.encrypted, true);
  const col = C.frameCollector(); let fr; for (const f of sync.json.frames) fr = col.add(f);
  assert.equal(C.openSync(mnemonic, fr.value).nonce, 0);
});

test("relay a FAST transfer", async () => {
  await mint(usdg, vault, 1_000_000_000n);
  const b = sign(C.KIND.Transfer, C.actionData.transfer({ token: usdg, to: ACC[6].address, amount: 10_000_000n }));
  assert.equal(b.mode, "fast");
  const r = await relay(b);
  assert.match(r.description, /Send/);
  assert.equal(await bal(usdg, ACC[6].address), 10_000_000n);
  // the same bundle again is refused (nonce moved on)
  const again = await app.api("/api/submit", { bundle: b });
  assert.equal(again.status, 400);
});

test("relay a STRICT transfer", async () => {
  await relay(sign(C.KIND.SetMode, C.actionData.setMode({ mode: 1 })));
  st.mode = 1;
  const b = sign(C.KIND.Transfer, C.actionData.transfer({ token: usdg, to: ACC[6].address, amount: 5_000_000n }));
  assert.equal(b.mode, "strict");
  await relay(b);
  assert.equal(await bal(usdg, ACC[6].address), 15_000_000n);
  assert.equal((await app.api(`/api/vault/${vault}`)).json.mode, 1);
});

test("NIST setup (verifier via CREATE2, bind 7 parts, setDsaKey) and a NIST transfer", async () => {
  // switching to NIST before setup is refused by the companion
  const early = sign(C.KIND.SetMode, C.actionData.setMode({ mode: 2 }));
  st.nonce -= 1; st.nextLeaf -= 1; st.history.shift(); // not sent: give the counters back
  const refused = await app.api("/api/submit", { bundle: early });
  assert.equal(refused.status, 400);
  assert.match(refused.json.error, /NIST/);
  const r = await app.api(`/api/vault/${vault}/nist`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.mldsa, "0xe2B4E5512AD7B55a0e39C1B35A241B78f071323b");
  assert.equal(r.json.txs.filter((t) => /^bind/.test(t.step)).length, 7);
  assert.ok((await node.pub.getCode({ address: r.json.mldsa })).length > 100, "the verifier is deployed");
  const s = await app.api(`/api/vault/${vault}`);
  assert.equal(s.json.nistReady, true);
  const again = await app.api(`/api/vault/${vault}/nist`, {});
  assert.equal(again.json.already, true);
  await relay(sign(C.KIND.SetMode, C.actionData.setMode({ mode: 2 })));
  st.mode = 2;
  const b = sign(C.KIND.Transfer, C.actionData.transfer({ token: usdg, to: ACC[6].address, amount: 1_000_000n }));
  assert.equal(b.mode, "nist");
  await relay(b);
  assert.equal(await bal(usdg, ACC[6].address), 16_000_000n);
});

test("hosted rules: only the vault's cold address may set them (Olympus fix 1)", async () => {
  // no plan yet: refused
  const ts0 = Math.floor(Date.now() / 1000);
  const msg = (ts) => `Olympus hosted Guardian rules\nvault: ${vault.toLowerCase()}\nmax single: 1000\nmax daily: 5000\ntime: ${ts}`;
  const none = await app.api("/api/hosted/rules", { vault, maxSingle: "1000", maxDaily: "5000", ts: ts0, signature: await cold.signMessage({ message: msg(ts0) }) });
  assert.equal(none.status, 400);
  assert.match(none.json.error, /Guardian Pro/);
  // a stranger pays for the vault's plan
  await mint(usdg, ACC[0].address, 100_000_000n);
  await send(node, 0, { address: usdg, abi: ERC20, functionName: "approve", args: [plans, 19_000_000n] });
  await send(node, 0, { address: plans, abi: PLANS_ABI, functionName: "subscribe", args: [vault, 1, false, 1n] });
  const ts = Math.floor(Date.now() / 1000);
  const byPayer = await app.api("/api/hosted/rules", { vault, maxSingle: "1000", maxDaily: "5000", ts, signature: await ACC[0].signMessage({ message: msg(ts) }) });
  assert.equal(byPayer.status, 400, "the payer may not set rules");
  assert.match(byPayer.json.error, /cold address/);
  const byCold = await app.api("/api/hosted/rules", { vault, maxSingle: "1000", maxDaily: "5000", ts, signature: await cold.signMessage({ message: msg(ts) }) });
  assert.equal(byCold.status, 200, JSON.stringify(byCold.json));
  assert.equal(byCold.json.rules.maxSingle, "1000");
  assert.equal(byCold.json.plan, 1);
});

let agent;
test("agent allowance and a demo x402 invoice paid end to end", async () => {
  // an x402 agent must have a per-invoice maximum
  const noMax = await app.api("/api/agents", { kind: "x402", vault });
  assert.equal(noMax.status, 400);
  const c = await app.api("/api/agents", { kind: "x402", vault, maxPerInvoice: "1000000", name: "demo" });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  agent = c.json;
  assert.equal(agent.key, undefined, "keys never leave the companion");
  await node.wallet(0).sendTransaction({ to: agent.address, value: parseEther("1") });
  const expiry = BigInt(Math.floor(Date.now() / 1000) + 30 * 86400);
  await relay(sign(C.KIND.SetAllowance, C.actionData.setAllowance({ agent: agent.address, token: usdg, daily: 5_000_000n, total: 20_000_000n, expiry, recipient: null })));
  const list = await app.api("/api/agents");
  assert.equal(list.json[0].remaining.today, "5000000");
  const before = await bal(usdg, payee.address);
  const r = await app.api(`/api/agents/${agent.id}/fetch`, { url: `${app.url}/demo/premium`, max: "250000" });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.status, 200, r.json.body);
  assert.match(r.json.body, /premium answer/);
  assert.equal(await bal(usdg, payee.address), before + 250_000n);
  agent.lastTx = r.json.paid.tx; agent.lastInvoice = r.json.paid.invoice;
});

test("agent fetch: explicit max per call and no private hosts (Olympus fix 8)", async () => {
  const noMax = await app.api(`/api/agents/${agent.id}/fetch`, { url: `${app.url}/demo/premium` });
  assert.equal(noMax.status, 400);
  assert.match(noMax.json.error, /max/);
  const lowMax = await app.api(`/api/agents/${agent.id}/fetch`, { url: `${app.url}/demo/premium`, max: "100000" });
  assert.equal(lowMax.status, 400);
  assert.match(lowMax.json.error, /above this call's max/);
  for (const url of [`http://127.0.0.1:${NODE_PORT}/`, `http://127.0.0.1:${APP_PORT}/api/config`, "http://localhost:8549/", "http://169.254.169.254/latest/meta-data/", "http://[::1]:8549/", "file:///etc/passwd"]) {
    const r = await app.api(`/api/agents/${agent.id}/fetch`, { url, max: "250000" });
    assert.equal(r.status, 400, url);
  }
});

test("demo x402 verifier: no replay, no forged events (Olympus fix 9)", async () => {
  const replay = await app.api("/demo/premium", null, { headers: { "x-payment": `${agent.lastInvoice}:${agent.lastTx}` } });
  assert.equal(replay.status, 402);
  // the same transaction with a fresh invoice is refused too
  const fresh = (await app.api("/demo/premium")).json.invoice;
  const reuse = await app.api("/demo/premium", null, { headers: { "x-payment": `${fresh}:${agent.lastTx}` } });
  assert.equal(reuse.status, 402);
  // a contract that is not an Olympus vault emits a perfect-looking AgentPaid: refused
  const runtime = "608036038060806000376060356040356020356000358460" + "00a400";
  const init = "0x60" + (runtime.length / 2).toString(16).padStart(2, "0") + "80600b6000396000f3" + runtime;
  const fake = await deploy(node, 0, { abi: [], bytecode: init });
  const inv = (await app.api("/demo/premium")).json.invoice;
  const topics = [toEventSelector("AgentPaid(address,address,address,uint256,bytes32)"), pad(agent.address), pad(usdg), pad(payee.address)];
  const data = encodeAbiParameters([{ type: "uint256" }, { type: "bytes32" }], [1_000_000n, pad(stringToHex(inv), { size: 32, dir: "right" })]);
  const fh = await node.wallet(0).sendTransaction({ to: fake, data: "0x" + topics.map((t) => t.slice(2)).join("") + data.slice(2) });
  const fr = await node.pub.waitForTransactionReceipt({ hash: fh });
  assert.equal(fr.logs.length, 1, "the fake emitted its event");
  const forged = await app.api("/demo/premium", null, { headers: { "x-payment": `${inv}:${fh}` } });
  assert.equal(forged.status, 402);
  assert.match(forged.json.error, /no matching payment/);
  // an invoice this server never issued
  const unknown = await app.api("/demo/premium", null, { headers: { "x-payment": `inv-made-up:${agent.lastTx}` } });
  assert.equal(unknown.status, 402);
});

test("guardian: CLI submit is recorded (fix 10), evacuation on a breach, re-arm (fix 4) and native outflows count (fix 4)", async () => {
  const g = await app.api(`/api/guardian/${vault}`, { maxSingle: "50", maxDaily: "500", unknownOwner: true });
  assert.equal(g.status, 200, JSON.stringify(g.json));
  await sleep(1200); // a scan pass or two, so the guardian has a starting block
  // a small owner transfer relayed from the command line: recorded, so "unknown owner" doesn't trip
  const file = join(env.OLYMPUS_DATA, "bundle.json");
  const small = sign(C.KIND.Transfer, C.actionData.transfer({ token: usdg, to: payee.address, amount: 5_000_000n }));
  writeFileSync(file, JSON.stringify(small));
  const out = await cli(["submit", file], env);
  assert.equal(out.code, 0, out.out);
  assert.match(out.out, /done in block/);
  const relayed = JSON.parse(readFileSync(join(env.OLYMPUS_DATA, "relayed.json"), "utf8")).list;
  assert.ok(relayed.some((k) => k.endsWith(small.action_hash.toLowerCase())));
  // the guardian records outflows on its next scan pass: wait for it instead of a fixed sleep (a busy machine scans late)
  await until(async () => (await app.api(`/api/guardian/${vault}`)).json.events.some((e) => e.kind === "outflow" && e.usd === "5"), 20_000);
  let s = (await app.api(`/api/guardian/${vault}`)).json;
  assert.ok(!s.events.some((e) => e.kind === "trip"), JSON.stringify(s.events));
  assert.ok(s.events.some((e) => e.kind === "outflow" && e.usd === "5"));
  // a $100 transfer breaks maxSingle $50: everything goes to the cold address
  const coldBefore = await bal(usdg, cold.address);
  const vaultUsdg = await bal(usdg, vault);
  await relay(sign(C.KIND.Transfer, C.actionData.transfer({ token: usdg, to: payee.address, amount: 100_000_000n })));
  await until(async () => (await bal(usdg, vault)) === 0n, 30_000);
  assert.equal(await bal(usdg, cold.address), coldBefore + vaultUsdg - 100_000_000n);
  s = (await app.api(`/api/guardian/${vault}`)).json;
  assert.ok(s.events.some((e) => e.kind === "evacuated" && e.ok), JSON.stringify(s.events.slice(0, 5)));
  assert.equal(s.tripped, true);
  // agents were cancelled by the evacuation
  assert.equal((await app.api("/api/agents")).json[0].remaining.today, "0");
  // funds come back: the guardian re-arms by itself
  await mint(usdg, vault, 300_000_000n);
  await node.wallet(0).sendTransaction({ to: vault, value: parseEther("1") });
  await until(async () => (await app.api(`/api/guardian/${vault}`)).json.events.some((e) => e.kind === "rearmed"), 30_000);
  // 0.05 ETH at $3000 = $150, above $50: the network's coin counts too
  const nativeTx = sign(C.KIND.Transfer, C.actionData.transfer({ token: C.NATIVE, to: payee.address, amount: parseEther("0.05") }));
  await relay(nativeTx);
  await until(async () => (await node.pub.getBalance({ address: vault })) === 0n && (await bal(usdg, vault)) === 0n, 30_000);
  s = (await app.api(`/api/guardian/${vault}`)).json;
  assert.ok(s.events.some((e) => e.kind === "outflow" && e.asset === "ETH" && e.usd === "150"), JSON.stringify(s.events.slice(0, 6)));
  assert.equal(s.events.filter((e) => e.kind === "evacuated" && e.ok).length, 2);
});

test("holders gate: one balance can't unlock several GitHub accounts (Olympus fix 3)", async () => {
  const token = await deploy(node, 0, artifact("test/Mocks.sol/MockUSDG.json"));
  const calls = [];
  const gh = createServer((req, res) => {
    calls.push(`${req.method} ${req.url}`);
    const m = /^\/users\/([\w-]+)$/.exec(req.url);
    if (req.method === "GET" && m) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ login: m[1], type: "User" }));
    if (req.method === "GET") return res.writeHead(200, { "content-type": "application/json" }).end("[]");
    res.writeHead(204).end();
  });
  await new Promise((r) => gh.listen(0, "127.0.0.1", r));
  Object.assign(process.env, {
    OLYMPUS_DATA: tmp("holders"), OLYMPUS_TOKEN: token, OLYMPUS_TOKEN_RPC: node.rpc, OLYMPUS_HOLDER_MIN: "100",
    GITHUB_HOLDERS_TOKEN: "test-token", GITHUB_API: `http://127.0.0.1:${gh.address().port}`, OLYMPUS_HOLDERS_REPO: "olympusvault/olympus-vault",
  });
  try {
    const H = await import("../src/holders.mjs");
    const [A, B] = [ACC[6], ACC[7]];
    const claim = async (acct, github) => { const ts = Date.now(); return H.claim({ github, wallet: acct.address, ts, signature: await acct.signMessage({ message: H.claimMessage(github, acct.address, ts) }) }); };
    const later = async () => { await node.call("evm_increaseTime", [4000]); await node.call("evm_mine"); };
    assert.equal((await H.status()).open, true);
    await mint(token, A.address, 100_000_000n);
    await assert.rejects(claim(A, "alice"), /held/, "tokens that just arrived don't count");
    await later();
    assert.equal((await claim(A, "alice")).github, "alice");
    assert.ok(calls.includes("PUT /repos/olympusvault/olympus-vault/collaborators/alice"));
    // A moves the tokens to B, B tries to unlock a second account at once
    await send(node, 6, { address: token, abi: ERC20, functionName: "transfer", args: [B.address, 100_000_000n] });
    await assert.rejects(claim(B, "bob"), /held/);
    await later();
    await assert.rejects(claim(B, "alice"), /another wallet/);
    // the re-check takes alice's access away (A no longer holds), then B can claim one account
    await H.recheck();
    assert.ok(calls.includes("DELETE /repos/olympusvault/olympus-vault/collaborators/alice"));
    assert.equal((await claim(B, "bob")).github, "bob");
    // A holds again but can't switch to a new account within 24 h of unlocking alice
    await mint(token, A.address, 100_000_000n);
    await later();
    await assert.rejects(claim(A, "carol"), /24 hours/);
    // a signature for another wallet is refused
    const ts = Date.now();
    await assert.rejects(H.claim({ github: "dave", wallet: A.address, ts, signature: await B.signMessage({ message: H.claimMessage("dave", A.address, ts) }) }), /does not match/);
  } finally { gh.close(); }
});

test("studio: the buyback key's secret is never stored, and burns work with it (Olympus fix 11)", async () => {
  const dir = tmp("studio");
  Object.assign(process.env, { OLYMPUS_DATA: dir, OLYMPUS_TOKEN_RPC: node.rpc, OLYMPUS_TOKEN_CHAIN_ID: "31337", OLYMPUS_NATIVE_USD: "3000" });
  delete process.env.OLYMPUS_BURN_SECRET;
  // config.mjs was imported earlier with another data folder: point it here for the studio
  const { CONFIG } = await import("../src/config.mjs");
  CONFIG.dataDir = dir;
  const token = await deploy(node, 0, artifact("test/Mocks.sol/MockUSDG.json"));
  mkdirSync(join(dir, "studio"), { recursive: true });
  writeFileSync(join(dir, "studio", "token.json"), JSON.stringify({ ca: token, symbol: "OLY" }));
  const S = await import("../src/studio.mjs");
  const pass = "correct horse battery staple";
  assert.throws(() => S.saveKey(KEYS[4]), /passphrase/);
  assert.equal(S.saveKey(KEYS[4], pass).address, ACC[4].address);
  const secrets = JSON.parse(readFileSync(join(dir, "studio", "secrets.json"), "utf8"));
  assert.deepEqual(Object.keys(secrets), ["studioKey"]);
  const enc = readFileSync(join(dir, "studio", "wallet.enc"), "utf8");
  assert.ok(!enc.includes(pass) && !enc.includes(KEYS[4].slice(2)));
  await mint(token, ACC[4].address, 7_000_000n);
  await assert.rejects(S.burnHeld("wrong passphrase!!"), /Wrong passphrase/);
  const r = await S.burnHeld(pass);
  assert.equal(r.ok, true);
  assert.equal(await bal(token, "0x000000000000000000000000000000000000dEaD"), 7_000_000n);
  // with OLYMPUS_BURN_SECRET set, that secret is used instead of a passphrase
  process.env.OLYMPUS_BURN_SECRET = "server side secret value";
  S.saveKey(KEYS[4]);
  await mint(token, ACC[4].address, 1_000_000n);
  assert.equal((await S.burnHeld()).ok, true);
  delete process.env.OLYMPUS_BURN_SECRET;
  await assert.rejects(S.burnHeld(pass), /Wrong passphrase/);
});
