// End to end with nothing simulated: the desktop app's own service makes the vault and signs, its QR frames go to the
// real companion, and the companion relays them to the real OlympusVault on a local Hardhat chain that uses Robinhood
// Chain's id (4663), so the action hashes are the ones the app signs for production. The companion's status QR goes
// back into the app. Covers FAST, STRICT and NIST transfers, an agent allowance and a mode change.
//   node test/real-chain.mjs   (about 4-6 minutes: SLH-DSA genesis in pure JS, NIST setup on chain)
import { createService } from "../src/service/service.mjs";
import * as C from "../core/index.mjs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const { parseAbi } = createRequire(new URL("../../companion/package.json", import.meta.url))("viem");
import { startNode, deploy, send, startCompanion, artifact, ACC, KEYS, tmp } from "../../companion/test/helpers.mjs";

const NODE_PORT = 8561, APP_PORT = 5996, CHAIN = 4663;
let pass = 0, fail = 0; const t0 = Date.now();
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "pass" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); };
const section = (s) => console.log(`\n— ${s}  [${((Date.now() - t0) / 1000).toFixed(0)} s]`);
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function mint(address,uint256)"]);
const VAULT_ABI = parseAbi(["function mode() view returns (uint8)", "function nonce() view returns (uint64)"]);
const relayer = ACC[1], guardian = ACC[2], cold = ACC[3], bob = ACC[6], agent = ACC[7];

let node, comp;
try {
  section("local chain (id 4663) + companion");
  node = await startNode(NODE_PORT, CHAIN);
  check("hardhat node runs as chain 4663", Number(await node.call("eth_chainId")) === CHAIN);
  const usdg = await deploy(node, 0, artifact("test/Mocks.sol/MockUSDG.json"));
  comp = await startCompanion({
    OLYMPUS_DATA: tmp("realchain"), OLYMPUS_RPC: node.rpc, OLYMPUS_CHAIN_ID: String(CHAIN), OLYMPUS_USDG: usdg,
    OLYMPUS_RELAYER_KEY: KEYS[1], OLYMPUS_GUARDIAN_KEY: KEYS[2], OLYMPUS_POLL_MS: "400", OLYMPUS_REQUIRE_PLAN: "0",
  }, APP_PORT);
  const bal = (who) => node.pub.readContract({ address: usdg, abi: ERC20, functionName: "balanceOf", args: [who] });
  const vread = (v, f) => node.pub.readContract({ address: v, abi: VAULT_ABI, functionName: f });

  section("the app makes the vault offline");
  const svc = createService({ dataDir: mkdtempSync(join(tmpdir(), "olympus-real-")) });
  const seed = svc.newSeed();
  svc.confirmSeed({ answers: Object.fromEntries(seed.challenge.map((i) => [i, seed.words[i]])) });
  const ov = await svc.create({ password: "correct horse battery", chainId: CHAIN, mode: "fast", guardian: guardian.address, evacuateTo: cold.address, chainLen: 16, wotsHeight: 3, label: "E2E" });
  check("vault created for Robinhood Chain", ov.chainId === CHAIN && ov.mode === "fast");
  const gen = svc.genesis();
  check("genesis as OLY1 frames", gen.frames.length > 5, `${gen.frames.length} frames`);

  section("genesis frames -> companion -> OlympusVault deployed");
  const dep = await comp.api("/api/deploy", { frames: gen.frames });
  check("companion deployed the vault from the app's frames", dep.status === 200 && /^0x[0-9a-fA-F]{40}$/.test(dep.json.vault || ""), dep.status !== 200 ? JSON.stringify(dep.json) : dep.json.vault);
  const vault = dep.json.vault;
  check("guardian and cold address come from the app's signed genesis", dep.json.guardian === guardian.address && dep.json.evacuateTo === cold.address);
  svc.setVaultAddress({ input: JSON.stringify({ vault, chain_id: CHAIN, identity: ov.identity }) });
  check("app took the vault address", svc.overview().vault.toLowerCase() === vault.toLowerCase());
  await send(node, 0, { address: usdg, abi: ERC20, functionName: "mint", args: [vault, 1_000_000_000n] });

  // app signs -> frames -> companion /api/submit -> chain
  async function act(name, action) {
    const p = svc.prepare(action), r = svc.sign({ draftId: p.draftId });
    const res = await comp.api("/api/submit", { frames: r.frames });
    check(`${name}: app frames relayed and run on chain (${r.bundle.mode})`, res.status === 200 && res.json.ok === true, res.status !== 200 || !res.json.ok ? JSON.stringify(res.json).slice(0, 300) : `nonce ${p.nonce}`);
    return res;
  }
  async function syncApp(name) {
    const s = await comp.api(`/api/vault/${vault}/sync`);
    const r = svc.sync({ input: s.json.frames.join("\n") });
    check(`${name}: companion status QR opens in the app (ML-KEM sealed)`, s.json.encrypted && r.sealed);
    return r;
  }
  const pay = (amount) => ({ type: "send", tokenKind: "custom", token: usdg, decimals: 6, symbol: "USDG", amount, to: bob.address });

  section("FAST mode");
  await act("send 10 USDG", pay("10"));
  check("bob received 10 USDG", (await bal(bob.address)) === 10_000_000n);
  let sy = await syncApp("after FAST send");
  const o1 = svc.overview();
  check("app balances come from the chain", o1.balances.some((b) => b.symbol === "USDG" && b.amount === "990000000") && o1.balances.length === 2, JSON.stringify(o1.balances));
  check("app nonce matches the chain", o1.nonce === Number(await vread(vault, "nonce")));

  section("agent allowance");
  await act("allow an agent 5/day, 50 total", { type: "allowance", agent: agent.address, tokenKind: "custom", token: usdg, decimals: 6, symbol: "USDG", daily: "5", total: "50", days: 30, recipientMode: "any", name: "Scout" });
  const rem = await comp.api(`/api/vault/${vault}`);
  check("vault still reads fine after the allowance", rem.status === 200 && rem.json.nonce === 2);

  section("STRICT mode");
  await act("switch to strict", { type: "mode", mode: "strict" });
  sy = await syncApp("after mode switch");
  check("chain and app agree: strict", Number(await vread(vault, "mode")) === 1 && svc.overview().mode === "strict");
  await act("send 5 USDG with a one-time key", pay("5"));
  check("bob has 15 USDG", (await bal(bob.address)) === 15_000_000n);

  section("NIST mode");
  const nist = await comp.api(`/api/vault/${vault}/nist`, {});
  check("companion bound the ML-DSA-65 key on chain", nist.status === 200, nist.status !== 200 ? JSON.stringify(nist.json).slice(0, 300) : nist.json.mldsa);
  await syncApp("after NIST setup");
  check("app learned NIST is ready from the status QR", svc.overview().nistReady === true || svc.prepare({ type: "mode", mode: "nist" }).draftId);
  await act("switch to NIST", { type: "mode", mode: "nist" });
  await syncApp("after NIST switch");
  check("chain and app agree: nist", Number(await vread(vault, "mode")) === 2 && svc.overview().mode === "nist");
  await act("send 1 USDG verified by ML-DSA-65 on chain", pay("1"));
  check("bob has 16 USDG", (await bal(bob.address)) === 16_000_000n);

  section("refusals");
  const p = svc.prepare(pay("1")), r = svc.sign({ draftId: p.draftId });
  const d = r.bundle.data, at = d.length - 3, tampered = { ...r.bundle, data: d.slice(0, at) + (d[at] === "0" ? "1" : "0") + d.slice(at + 1) }; // amount +/- a few units, still valid hex
  const bad = await comp.api("/api/submit", { bundle: tampered });
  check("a tampered bundle is refused", bad.status === 400 || bad.json.ok === false, JSON.stringify(bad.json).slice(0, 160));
  const good = await comp.api("/api/submit", { frames: r.frames });
  check("the untampered bundle still goes through", good.status === 200 && good.json.ok === true);
  const replay = await comp.api("/api/submit", { frames: r.frames });
  check("replaying it is refused", replay.status === 400 || replay.json.ok === false);
  check("bob has 17 USDG", (await bal(bob.address)) === 17_000_000n);
} catch (e) {
  fail++; console.log("FAIL  crashed: " + (e.stack || e.message));
} finally {
  comp?.stop(); node?.stop();
  console.log(`\n${pass} passed, ${fail} failed (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  process.exit(fail ? 1 : 0);
}
