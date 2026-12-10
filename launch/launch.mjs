// Olympus Vault launch: everything that has to happen on chain before the site's proof sections fill themselves.
// One run, resumable (every result is kept in <state>/state.json; a re-run skips what is done):
//   1. OlympusMLDSA65 through the standard CREATE2 deployer with salt 0 (the same address on every network)
//   2. OlympusPlans(usdg, treasury): no owner, prices and treasury fixed
//   3. a demo vault made offline by the desktop app's own code, deployed by the companion from its genesis frames
//   4. a FAST transfer, an x402 agent paying an invoice, an agent on a small allowance, and the contract's refusals
//      (OverLimit, then NotAgent after a signed revoke) as real reverted transactions, each with a `cast` replay
//   5. NIST mode: the ML-DSA-65 key bound on chain and a transfer verified by the contract
//   6. Sourcify verification of the verifier, plans and vault
//   7. writes web/site/proof/evidence.json, web/site/proof/agents.txt, web/site/try/live.json and <state>/companion.env
// Keys: one deployer key (gas + a little USDG) is made in <state> the first time and never printed. The demo vault's
// seed stays in <state>/app, locked with a random password kept in <state>. Nothing else is needed from anyone.
//   node launch/launch.mjs --treasury 0x…                     (Robinhood Chain)
//   node launch/rehearse.mjs                                    (the same run on a local chain with id 4663)
import { createService } from "../app/src/service/service.mjs";
import * as C from "../app/core/index.mjs";
import { startCompanion, CREATE2 } from "../companion/test/helpers.mjs";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
const req = createRequire(new URL("../companion/package.json", import.meta.url));
const { createPublicClient, createWalletClient, http, defineChain, parseAbi, encodeFunctionData, keccak256, formatEther, formatUnits, getAddress } = req("viem");
const { privateKeyToAccount, generatePrivateKey } = req("viem/accounts");

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = resolve(HERE, "..");
const ART = (p) => JSON.parse(readFileSync(join(ROOT, "contracts/artifacts/contracts", p), "utf8"));
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);
const VAULT = parseAbi(["function agentPay(address to, uint256 amount, bytes32 memo)", "function MLDSA() view returns (address)"]);
const MLDSA_ADDRESS = "0xe2B4E5512AD7B55a0e39C1B35A241B78f071323b";

export const ROBINHOOD = { chainId: 4663, rpc: "https://rpc.mainnet.chain.robinhood.com", explorer: "https://explorer.mainnet.chain.robinhood.com", usdg: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", name: "Robinhood Chain" };
const U = (x) => BigInt(Math.round(Number(x) * 1e6)); // USDG has 6 decimals

export async function run(o) {
  const opt = { ...ROBINHOOD, state: join(HERE, "state"), port: 5999, sourcify: true, write: true, minEth: "0.006", minUsdg: "0.2", agentGas: "0.0004", log: console.log, ...o };
  const log = (s) => opt.log(s);
  mkdirSync(opt.state, { recursive: true });
  const SF = join(opt.state, "state.json");
  const st = existsSync(SF) ? JSON.parse(readFileSync(SF, "utf8")) : {};
  const save = () => writeFileSync(SF, JSON.stringify(st, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  const key = (name) => { const f = join(opt.state, name + ".key"); if (!existsSync(f)) writeFileSync(f, generatePrivateKey(), { mode: 0o600 }); return readFileSync(f, "utf8").trim(); };
  if (!opt.treasury || !/^0x[0-9a-fA-F]{40}$/.test(opt.treasury)) throw new Error("give --treasury 0x… (where plan payments go, and the demo vault's cold address)");
  const treasury = getAddress(opt.treasury);

  const chain = defineChain({ id: opt.chainId, name: opt.name, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [opt.rpc] } } });
  const pub = createPublicClient({ chain, transport: http(opt.rpc, { timeout: 90_000, retryCount: 4 }), pollingInterval: 1000 });
  const deployer = privateKeyToAccount(key("deployer")), guardian = privateKeyToAccount(key("guardian")), refuser = privateKeyToAccount(key("refuser"));
  const rawPub = createPublicClient({ chain, transport: http(opt.rpc, { timeout: 90_000, retryCount: 0 }) });
  const W = (acc) => createWalletClient({ account: acc, chain, transport: http(opt.rpc, { timeout: 90_000, retryCount: 4 }) });
  const wait = async (hash, what) => { const r = await pub.waitForTransactionReceipt({ hash, timeout: 300_000 }); if (r.status !== "success") throw new Error(`${what} reverted (${hash})`); gas(r); return r; };
  st.gas = st.gas || "0"; const gas = (r) => { st.gas = (BigInt(st.gas) + r.gasUsed * (r.effectiveGasPrice || 0n)).toString(); };
  const bal = (a) => pub.readContract({ address: opt.usdg, abi: ERC20, functionName: "balanceOf", args: [a] });
  const tx = (h) => `${opt.explorer}/tx/${h}`;

  log(`network ${opt.name} (${opt.chainId}) · deployer ${deployer.address} · treasury ${treasury}`);
  if (Number(await pub.getChainId()) !== opt.chainId) throw new Error("the RPC is not chain " + opt.chainId);

  // 0. funds
  const eth = await pub.getBalance({ address: deployer.address }), usdg = await bal(deployer.address);
  const needEth = BigInt(Math.round(Number(opt.minEth) * 1e18)), needUsdg = U(opt.minUsdg);
  if (!st.funded && (eth < needEth || usdg < needUsdg)) {
    log(`FUND ME: send at least ${opt.minEth} ETH and ${opt.minUsdg} USDG on ${opt.name} to ${deployer.address}`);
    log(`         it has ${formatEther(eth)} ETH and ${formatUnits(usdg, 6)} USDG now. Re-run after it lands.`);
    return { needsFunds: true, deployer: deployer.address };
  }
  st.funded = true; save();

  // 1. verifier
  if (!(await pub.getCode({ address: MLDSA_ADDRESS }))) {
    if (!(await pub.getCode({ address: CREATE2 }))) throw new Error("this network has no CREATE2 deployer at " + CREATE2);
    log("1. deploying OlympusMLDSA65 through CREATE2 (salt 0)…");
    const h = await W(deployer).sendTransaction({ to: CREATE2, data: "0x" + "00".repeat(32) + ART("OlympusMLDSA65.sol/OlympusMLDSA65.json").bytecode.slice(2) });
    await wait(h, "verifier deploy"); st.verifierTx = h;
    if (!(await pub.getCode({ address: MLDSA_ADDRESS }))) throw new Error("the verifier did not land at " + MLDSA_ADDRESS + " (bytecode differs from the one the vault pins)");
  }
  st.verifier = MLDSA_ADDRESS; save(); log(`1. verifier ${MLDSA_ADDRESS} ✓`);

  // 2. plans (deployed by the owner's own wallet from the panel when --plans is given)
  if (!st.plans && opt.plans) {
    const r = await pub.getTransactionReceipt({ hash: opt.plansTx });
    if (!r || r.status !== "success" || getAddress(r.contractAddress || "0x0000000000000000000000000000000000000000") !== getAddress(opt.plans)) throw new Error("--plans-tx does not deploy --plans");
    if (!(await pub.getCode({ address: opt.plans }))) throw new Error("no code at --plans " + opt.plans);
    st.plans = getAddress(opt.plans); st.plansTx = opt.plansTx; st.plansBlock = r.blockNumber.toString(); save();
  }
  if (!st.plans) {
    log("2. deploying OlympusPlans…");
    const a = ART("OlympusPlans.sol/OlympusPlans.json");
    const h = await W(deployer).deployContract({ abi: a.abi, bytecode: a.bytecode, args: [opt.usdg, treasury] });
    const r = await wait(h, "plans deploy"); st.plans = r.contractAddress; st.plansTx = h; st.plansBlock = r.blockNumber.toString(); save();
  }
  log(`2. plans ${st.plans} ✓`);

  // 3. companion (its own relayer key, funded from the deployer, so the two never race for a nonce) and the demo vault
  const relayer = privateKeyToAccount(key("relayer"));
  { const b = await pub.getBalance({ address: relayer.address }), want = BigInt(Math.round(Number(opt.relayerGas || "0.002") * 1e18)); if (b < want) await wait(await W(deployer).sendTransaction({ to: relayer.address, value: want - b }), "relayer gas"); }
  const comp = await startCompanion({
    OLYMPUS_DATA: join(opt.state, "companion"), OLYMPUS_RPC: opt.rpc, OLYMPUS_CHAIN_ID: String(opt.chainId), OLYMPUS_USDG: opt.usdg,
    OLYMPUS_RELAYER_KEY: key("relayer"), OLYMPUS_GUARDIAN_KEY: key("guardian"), OLYMPUS_REQUIRE_PLAN: "0", OLYMPUS_PLANS: st.plans,
    OLYMPUS_DEMO_PRICE: "10000", OLYMPUS_POLL_MS: "1500",
  }, opt.port);
  try {
    const svc = createService({ dataDir: join(opt.state, "app") });
    st.vaultPassword = st.vaultPassword || randomBytes(18).toString("base64url"); save();
    if (!st.vault) {
      if (!existsSync(join(opt.state, "app", "vault.json")) || !st.created) {
        log("3. making the demo vault offline (seed, SLH-DSA genesis: a few minutes in pure JS)…");
        const seed = svc.newSeed();
        svc.confirmSeed({ answers: Object.fromEntries(seed.challenge.map((i) => [i, seed.words[i]])) });
        await svc.create({ password: st.vaultPassword, chainId: opt.chainId, mode: "fast", guardian: guardian.address, evacuateTo: treasury, chainLen: 64, wotsHeight: 4, label: "Olympus demo vault" });
        st.created = true; save();
      } else await svc.unlock({ password: st.vaultPassword });
      const dep = await comp.api("/api/deploy", { frames: svc.genesis().frames });
      if (dep.status !== 200) throw new Error("vault deploy: " + JSON.stringify(dep.json));
      st.vault = dep.json.vault; st.vaultTx = dep.json.tx || null; save();
      svc.setVaultAddress({ input: JSON.stringify({ vault: st.vault, chain_id: opt.chainId, identity: svc.overview().identity }) });
    } else await svc.unlock({ password: st.vaultPassword });
    log(`3. demo vault ${st.vault} ✓`);
    const vault = st.vault;
    const sync = async () => { const s = await comp.api(`/api/vault/${vault}/sync`); svc.sync({ input: s.json.frames.join("\n") }); };
    await sync();
    const act = async (what, action) => {
      const p = svc.prepare(action), r = svc.sign({ draftId: p.draftId });
      const res = await comp.api("/api/submit", { frames: r.frames });
      if (res.status !== 200 || !res.json.ok) throw new Error(`${what}: ${JSON.stringify(res.json).slice(0, 300)}`);
      await sync(); return res.json.tx || res.json.reveal || res.json.hash || null;
    };
    const pay = (to, amount) => ({ type: "send", tokenKind: "custom", token: opt.usdg, decimals: 6, symbol: "USDG", amount, to });

    // 4a. fund the vault, a FAST transfer
    if (!st.vaultFunded) { const h = await W(deployer).writeContract({ address: opt.usdg, abi: ERC20, functionName: "transfer", args: [vault, U("0.12")] }); await wait(h, "fund vault"); st.vaultFunded = h; save(); }
    if (!st.fastTx) { st.fastTx = await act("FAST transfer", pay(treasury, "0.01")); save(); }
    log(`4. FAST transfer ✓ ${st.fastTx || ""}`);

    // 4b. an x402 agent pays an invoice (invoice id as memo)
    const fundGas = async (a) => { const b = await pub.getBalance({ address: a }); const want = BigInt(Math.round(Number(opt.agentGas) * 1e18)); if (b < want) await wait(await W(deployer).sendTransaction({ to: a, value: want - b }), "agent gas"); };
    const expiry = Math.floor(Date.now() / 1000) + 30 * 86400;
    if (!st.x402) {
      let ag = st.x402Agent;
      if (!ag) { const c = await comp.api("/api/agents", { kind: "x402", vault, maxPerInvoice: "20000", name: "Demo x402 agent" }); if (c.status !== 200) throw new Error("x402 agent: " + JSON.stringify(c.json)); ag = st.x402Agent = { id: c.json.id, address: c.json.address }; save(); }
      await fundGas(ag.address);
      if (!st.x402Allow) { st.x402Allow = await act("x402 allowance", { type: "allowance", agent: ag.address, tokenKind: "custom", token: opt.usdg, decimals: 6, symbol: "USDG", daily: "0.03", total: "0.05", days: 30, recipientMode: "any", name: "Demo x402 agent" }); save(); }
      const r = await comp.api(`/api/agents/${ag.id}/fetch`, { url: `${comp.url}/demo/premium`, max: "20000" });
      if (r.status !== 200 || r.json.status !== 200) throw new Error("x402 payment: " + JSON.stringify(r.json).slice(0, 300));
      st.x402 = { tx: r.json.paid.tx, invoice: r.json.paid.invoice }; save();
    }
    log(`4. x402 invoice ${st.x402.invoice} paid ✓ ${st.x402.tx}`);

    // 4c. an agent on a small allowance: pays, goes over its daily cap (OverLimit), is revoked (NotAgent)
    const sendRaw = async (acc, data, what) => {
      const w = W(acc);
      const nonce = await pub.getTransactionCount({ address: acc.address, blockTag: "pending" });
      const fees = await pub.estimateFeesPerGas().catch(() => ({}));
      const raw = await w.signTransaction({ to: vault, data, gas: 250_000n, nonce, chain, ...fees });
      const hash = keccak256(raw);
      // sent once, without retries: a node may answer a refused call with an error although it mined it, so the
      // receipt (looked up by the signed transaction's own hash) decides, not the answer
      let sendErr = null;
      try { await rawPub.request({ method: "eth_sendRawTransaction", params: [raw] }); } catch (e) { sendErr = e; }
      const r = await pub.waitForTransactionReceipt({ hash, timeout: sendErr ? 60_000 : 300_000 }).catch((e) => { throw sendErr || e; }); gas(r);
      if (r.status !== "reverted") throw new Error(`${what} was expected to be refused but went through (${hash})`);
      return { hash, block: r.blockNumber };
    };
    const payData = (amount, note) => encodeFunctionData({ abi: VAULT, functionName: "agentPay", args: [treasury, U(amount), keccak256(new TextEncoder().encode(note))] });
    const castCall = (amount, note, block) => `cast call ${vault} "agentPay(address,uint256,bytes32)" ${treasury} ${U(amount)} $(cast keccak "${note}") --from ${refuser.address} --block ${block} --rpc-url ${opt.rpc}`;
    await fundGas(refuser.address);
    if (!st.refAllow) { st.refAllow = await act("small allowance", { type: "allowance", agent: refuser.address, tokenKind: "custom", token: opt.usdg, decimals: 6, symbol: "USDG", daily: "0.01", total: "0.02", days: 30, recipientMode: "any", name: "Small agent" }); save(); }
    if (!st.refPaid) { const h = await W(refuser).writeContract({ address: vault, abi: VAULT, functionName: "agentPay", args: [treasury, U("0.01"), keccak256(new TextEncoder().encode("order #1"))] }); await wait(h, "agent pays"); st.refPaid = h; save(); }
    if (!st.overLimit) { const r = await sendRaw(refuser, payData("0.01", "order #2"), "over the daily cap"); st.overLimit = { tx: r.hash, cast: castCall("0.01", "order #2", r.block) + `\ncast run ${r.hash} --rpc-url ${opt.rpc}` }; save(); }
    log(`4. OverLimit refusal ✓ ${st.overLimit.tx}`);
    if (!st.revokeTx) { st.revokeTx = await act("revoke", { type: "revoke", agent: refuser.address }); save(); }
    if (!st.notAgent) { const r = await sendRaw(refuser, payData("0.005", "order #3"), "after the revoke"); st.notAgent = { tx: r.hash, cast: castCall("0.005", "order #3", r.block) + `\ncast run ${r.hash} --rpc-url ${opt.rpc}` }; save(); }
    log(`4. NotAgent refusal ✓ ${st.notAgent.tx}`);

    // 5. NIST
    if (!st.nistSetup) {
      log("5. binding the ML-DSA-65 key on chain (7 parts)…");
      const n = await comp.api(`/api/vault/${vault}/nist`, {});
      if (n.status !== 200) throw new Error("NIST setup: " + JSON.stringify(n.json).slice(0, 300));
      st.nistSetup = (n.json.txs || []).map((t) => t.tx); save(); await sync();
    }
    if (!st.nistMode) { st.nistMode = await act("switch to NIST", { type: "mode", mode: "nist" }); save(); }
    if (!st.nistTx) { st.nistTx = await act("NIST transfer", pay(treasury, "0.01")); save(); }
    log(`5. NIST transfer verified by the contract ✓ ${st.nistTx}`);
  } catch (e) { log("companion log (tail):\n" + comp.log().slice(-3000)); throw e; } finally { comp.stop(); }

  // 6. Sourcify
  if (opt.sourcify) {
    st.sourcify = st.sourcify || {};
    for (const [name, address, file] of [["OlympusMLDSA65", st.verifier, "contracts/OlympusMLDSA65.sol"], ["OlympusPlans", st.plans, "contracts/OlympusPlans.sol"], ["OlympusVault", st.vault, "contracts/OlympusVault.sol"]]) {
      if (st.sourcify[name] === "exact_match" || st.sourcify[name] === "match") continue;
      st.sourcify[name] = await sourcify(opt.chainId, address, file, name).catch((e) => "error: " + e.message); save();
      log(`6. Sourcify ${name}: ${st.sourcify[name]}`);
    }
  }

  // 7. what the site and the production companion read
  const evidence = {
    _doc: "Read by /proof/ and the home page; /proof/agents.txt is generated from it. Fill only with real, public data. chains[]: { name, chainId, explorer, vault, verifier, plans, transferTx } (addresses; Sourcify links are made from chainId + address). nist[] and agents.runs[]: { what, tx, refusal?, cast? }.",
    updated: new Date().toISOString().slice(0, 10), github: opt.github || null,
    chains: [{ name: opt.name, chainId: opt.chainId, explorer: opt.explorer, vault: st.vault, verifier: st.verifier, plans: st.plans, transferTx: st.fastTx, sourcify: { vault: st.sourcify?.OlympusVault || null, verifier: st.sourcify?.OlympusMLDSA65 || null, plans: st.sourcify?.OlympusPlans || null } }],
    nist: [...(st.nistSetup || []).map((h, i) => ({ what: i < 2 ? `Key data ${i ? "B" : "A"} stored` : `Key bound, part ${i - 1} of 7`, tx: h })), { what: "Switch to NIST mode (signed offline)", tx: st.nistMode }, { what: "Transfer verified by ML-DSA-65 on chain", tx: st.nistTx }].filter((x) => /^0x[0-9a-f]{64}$/i.test(x.tx || "")),
    agents: { chainId: opt.chainId, explorer: opt.explorer, vault: st.vault, agent: refuser.address, runs: [
      { what: "Allowance for the x402 agent (signed offline)", tx: st.x402Allow }, { what: `x402 invoice ${st.x402.invoice} paid, invoice id as memo`, tx: st.x402.tx },
      { what: "Allowance: 0.01 USDG a day, 0.02 in total (signed offline)", tx: st.refAllow }, { what: "Agent pays 0.01 USDG", tx: st.refPaid },
      { what: "Agent tries 0.01 USDG more the same day", tx: st.overLimit.tx, refusal: "OverLimit() 0xb92612ed", cast: st.overLimit.cast },
      { what: "Owner revokes the agent (signed offline)", tx: st.revokeTx },
      { what: "Revoked agent tries 0.005 USDG", tx: st.notAgent.tx, refusal: "NotAgent() 0x0d9ab13f", cast: st.notAgent.cast },
    ].filter((x) => /^0x[0-9a-f]{64}$/i.test(x.tx || "")) },
  };
  const live = { _doc: "Read by /try/live.js. Filled by launch/launch.mjs.", chainId: opt.chainId, rpc: opt.rpc, explorer: opt.explorer, usdg: opt.usdg, vault: st.vault, verifier: st.verifier, txs: evidence.nist.map((x) => ({ what: x.what, hash: x.tx })) };
  const out = opt.siteDir || (opt.write ? join(ROOT, "web/site") : join(opt.state, "site"));
  mkdirSync(join(out, "proof"), { recursive: true }); mkdirSync(join(out, "try"), { recursive: true });
  writeFileSync(join(out, "proof/evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
  writeFileSync(join(out, "proof/agents.txt"), agentsTxt(evidence));
  writeFileSync(join(out, "try/live.json"), JSON.stringify(live, null, 2) + "\n");
  writeFileSync(join(opt.state, "companion.env"), `OLYMPUS_PLANS=${st.plans}\nOLYMPUS_PLANS_FROM=${st.plansBlock}\nOLYMPUS_CHAIN_ID=${opt.chainId}\nOLYMPUS_USDG=${opt.usdg}\n`);
  log(`7. wrote ${out}/proof/evidence.json, proof/agents.txt, try/live.json and ${opt.state}/companion.env`);
  log(`gas spent: ${formatEther(BigInt(st.gas))} ETH`);
  return { ...st, evidence, live };
}

function agentsTxt(e) {
  const a = e.agents, L = [];
  L.push("Olympus Vault: an AI agent paying from a vault, on chain", "========================================================", `${e.updated}. Generated from /proof/evidence.json by launch/launch.mjs.`, "");
  L.push(`Network: chain ${a.chainId} · vault ${a.vault} · agent ${a.agent}`, `Explorer: ${a.explorer}`, "");
  a.runs.forEach((r, i) => { L.push(`${i + 1}. ${r.what}${r.refusal ? `  ->  REFUSED: ${r.refusal}` : ""}`, `   ${a.explorer}/tx/${r.tx}`); if (r.cast) L.push("   Replay it yourself (Foundry):", ...r.cast.split("\n").map((c) => "     " + c)); L.push(""); });
  return L.join("\n") + "\n";
}

export async function sourcify(chainId, address, file, name) {
  const dir = join(ROOT, "contracts/artifacts/build-info");
  const bi = readdirSync(dir).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8"))).find((b) => b.output?.contracts?.[file]?.[name]);
  if (!bi) throw new Error("no build info for " + name);
  const r = await fetch(`https://sourcify.dev/server/v2/verify/${chainId}/${address}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stdJsonInput: bi.input, compilerVersion: bi.solcLongVersion, contractIdentifier: `${file}:${name}` }) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 409) return "exact_match";
  if (!j.verificationId) throw new Error(`${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  for (let i = 0; i < 60; i++) {
    await new Promise((ok) => setTimeout(ok, 5000));
    const s = await (await fetch(`https://sourcify.dev/server/v2/verify/${j.verificationId}`)).json();
    if (s.isJobCompleted) return s.contract?.match || s.contract?.runtimeMatch || (s.error ? "error: " + s.error.message : "done");
  }
  return "pending (check sourcify.dev later)";
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), arg = (k) => { const i = a.indexOf("--" + k); return i >= 0 ? a[i + 1] : undefined; };
  run({ treasury: arg("treasury"), rpc: arg("rpc") || ROBINHOOD.rpc, github: arg("github"), sourcify: !a.includes("--no-sourcify"),
    ...(arg("plans") ? { plans: arg("plans"), plansTx: arg("plans-tx") } : {}), ...(arg("min-eth") ? { minEth: arg("min-eth") } : {}), ...(arg("min-usdg") ? { minUsdg: arg("min-usdg") } : {}), ...(arg("site") ? { siteDir: arg("site") } : {}) })
    .then((r) => process.exit(r.needsFunds ? 2 : 0), (e) => { console.error("FAILED: " + (e.stack || e.message)); process.exit(1); });
}
