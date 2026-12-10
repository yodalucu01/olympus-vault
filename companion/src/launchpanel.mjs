// The launch from the owner panel. The owner's own wallet signs the contract deployments (the ML-DSA-65 verifier through
// the standard CREATE2 deployer, and OlympusPlans with the treasury fixed) and funds the launch helper wallet; the helper
// (its key stays in the root-only launch folder) then runs the rest of launch/launch.mjs: the demo vault, the agents, the
// refusals, NIST mode and Sourcify. This module only builds unsigned transactions, checks receipts, and drops a request
// file that a root systemd unit (olympus-launch.path) picks up. It never holds a key and never sends a transaction.
import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";
import { CONFIG } from "./config.mjs";

const DIR = process.env.OLYMPUS_LAUNCH_DIR || path.join(CONFIG.dataDir, "launch");
const RPC = (process.env.OLYMPUS_TOKEN_RPC || process.env.RPC_URL || "https://rpc.mainnet.chain.robinhood.com").split(",")[0].trim();
const provider = new ethers.JsonRpcProvider(RPC, 4663, { staticNetwork: true });
const EXPLORER = "https://explorer.mainnet.chain.robinhood.com";
export const CREATE2 = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
export const MLDSA_ADDRESS = "0xe2B4E5512AD7B55a0e39C1B35A241B78f071323b";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const HELPER_ETH = ethers.parseEther(process.env.OLYMPUS_LAUNCH_HELPER_ETH || "0.004");
const HELPER_USDG = 200_000n; // 0.2 USDG (6 decimals)
const ERC20 = new ethers.Interface(["function balanceOf(address) view returns (uint256)", "function transfer(address to, uint256 amount) returns (bool)"]);

const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || ""));
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")); } catch { return d; } };
const write = (f, v) => { fs.mkdirSync(DIR, { recursive: true }); const p = path.join(DIR, f), t = p + ".tmp"; fs.writeFileSync(t, JSON.stringify(v, null, 1)); fs.renameSync(t, p); };
const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const hex = (n) => "0x" + BigInt(n).toString(16);
async function again(fn, n = 4) { let e; for (let i = 0; i < n; i++) { try { return await fn(); } catch (x) { e = x; await new Promise((r) => setTimeout(r, 800 * (i + 1))); } } throw e; }

const treasury = () => (isAddr(process.env.OLYMPUS_TREASURY) ? ethers.getAddress(process.env.OLYMPUS_TREASURY) : null);
const helper = () => (isAddr(process.env.OLYMPUS_DEPLOYER) ? ethers.getAddress(process.env.OLYMPUS_DEPLOYER) : null);
// bytecode copied out of the root-only launch folder at install time (public data: the same as on GitHub)
const artifacts = () => { const a = read("artifacts.json", null); if (!a || !a.verifierInit || !a.plansBytecode) throw bad("The launch is not installed on this server yet.", 503); return a; };

function tail(file, n = 30) { try { return fs.readFileSync(path.join(DIR, file), "utf8").split("\n").filter(Boolean).slice(-n); } catch { return []; } }

/** Everything the panel shows about the launch, read from the chain and the launch folder. */
export async function status() {
  const t = treasury(), h = helper(), mine = read("owner.json", {}), run = read("run.json", {});
  const v = { treasury: t, helper: h, explorer: EXPLORER, verifierAddress: MLDSA_ADDRESS, need: { eth: ethers.formatEther(HELPER_ETH), usdg: "0.2" }, plans: mine.plans || null, plansTx: mine.plansTx || null, verifierTx: mine.verifierTx || null, run, log: tail("launch.log") };
  try {
    const [code, eth, usdg, txs] = await Promise.all([
      again(() => provider.getCode(MLDSA_ADDRESS)), h ? again(() => provider.getBalance(h)) : 0n,
      h ? again(() => provider.call({ to: USDG, data: ERC20.encodeFunctionData("balanceOf", [h]) })).then((r) => BigInt(r)) : 0n, h ? again(() => provider.getTransactionCount(h)) : 0]);
    Object.assign(v, { verifierLive: code && code !== "0x", helperEth: ethers.formatEther(eth), helperUsdg: ethers.formatUnits(usdg, 6), helperTxs: txs, helperFunded: eth >= HELPER_ETH && usdg >= HELPER_USDG });
  } catch (e) { v.error = e.shortMessage || e.message; }
  v.stage = run.state === "done" ? "done" : run.state === "running" || run.state === "queued" ? "running" : run.state === "failed" ? "failed" : v.verifierLive && v.plans && v.helperFunded ? "ready" : "todo";
  return v;
}

/** The transactions the owner's wallet still has to sign, in order. Each is unsigned; the wallet signs it. */
export async function ownerTxs(wallet) {
  if (!isAddr(wallet)) throw bad("Connect the owner wallet first.");
  const t = treasury(), h = helper(); if (!t || !h) throw bad("The launch is not configured on this server (treasury and helper).", 503);
  const a = artifacts(), s = await status(), from = ethers.getAddress(wallet), list = [];
  if (!s.verifierLive) list.push({ id: "verifier", what: "Deploy the ML-DSA-65 verifier", tx: { to: CREATE2, value: "0x0", data: "0x" + "00".repeat(32) + a.verifierInit.replace(/^0x/, "") } });
  if (!s.plans) {
    const args = ethers.AbiCoder.defaultAbiCoder().encode(["address", "address"], [USDG, t]).slice(2);
    list.push({ id: "plans", what: "Deploy OlympusPlans (treasury " + t.slice(0, 6) + "…" + t.slice(-4) + ")", tx: { value: "0x0", data: a.plansBytecode + args } });
  }
  const eth = ethers.parseEther(s.helperEth || "0"), usdg = ethers.parseUnits(s.helperUsdg || "0", 6);
  if (eth < HELPER_ETH) list.push({ id: "helperEth", what: `Send ${ethers.formatEther(HELPER_ETH - eth)} ETH of gas to the launch helper`, tx: { to: h, value: hex(HELPER_ETH - eth), data: "0x" } });
  if (usdg < HELPER_USDG) list.push({ id: "helperUsdg", what: `Send ${ethers.formatUnits(HELPER_USDG - usdg, 6)} USDG to the launch helper`, tx: { to: USDG, value: "0x0", data: ERC20.encodeFunctionData("transfer", [h, HELPER_USDG - usdg]) } });
  // check the wallet can pay for all of it before the first signature, so it never stops half way
  const needUsdg = list.filter((x) => x.id === "helperUsdg").reduce((n) => n + (HELPER_USDG - usdg), 0n), needEth = list.filter((x) => x.id === "helperEth").reduce((n) => n + (HELPER_ETH - eth), 0n) + ethers.parseEther("0.0005");
  const [myEth, myUsdg] = await Promise.all([again(() => provider.getBalance(from)), again(() => provider.call({ to: USDG, data: ERC20.encodeFunctionData("balanceOf", [from]) })).then((r) => BigInt(r))]);
  if (myUsdg < needUsdg) throw bad(`Your wallet has ${ethers.formatUnits(myUsdg, 6)} USDG on Robinhood Chain and the launch needs ${ethers.formatUnits(needUsdg, 6)}. Get USDG on Robinhood Chain first (swap a little ETH to USDG), then press Deploy again. Nothing was sent.`);
  if (myEth < needEth) throw bad(`Your wallet has ${ethers.formatEther(myEth)} ETH on Robinhood Chain and the launch needs about ${ethers.formatEther(needEth)} (helper gas plus fees). Add ETH, then press Deploy again. Nothing was sent.`);
  // gas from the server where it can be estimated (some wallets misjudge big deployments on Robinhood Chain)
  for (const x of list) { try { x.tx.gas = hex(((await provider.estimateGas({ from, ...x.tx, value: BigInt(x.tx.value) })) * 13n) / 10n); } catch {} }
  return { txs: list };
}

/** After the wallet sends one of them: check the receipt and keep what the launch needs (the Plans address). */
export async function recordOwnerTx(id, hashRaw) {
  const hash = String(hashRaw || "").trim().toLowerCase(); if (!/^0x[0-9a-f]{64}$/.test(hash)) throw bad("That is not a transaction hash.");
  let rc = null; for (let i = 0; i < 40 && !rc; i++) { rc = await provider.getTransactionReceipt(hash).catch(() => null); if (!rc) await new Promise((r) => setTimeout(r, 3000)); }
  if (!rc) throw bad("Not confirmed yet. Press Deploy again in a minute: finished steps are skipped.", 404);
  if (rc.status !== 1) throw bad("That transaction failed on chain.");
  const mine = read("owner.json", {});
  if (id === "plans") {
    if (!rc.contractAddress) throw bad("That transaction created no contract.");
    if ((await provider.getCode(rc.contractAddress)) === "0x") throw bad("No code at the new Plans address.");
    mine.plans = ethers.getAddress(rc.contractAddress); mine.plansTx = hash;
  } else if (id === "verifier") mine.verifierTx = hash;
  else (mine.funding ||= []).push({ id, tx: hash });
  write("owner.json", mine);
  return { ok: true, id, tx: hash, plans: mine.plans || null };
}

/** Asks the root launch unit to run the rest. Refused until the verifier, Plans and the helper's funds are on chain. */
export async function start() {
  const s = await status();
  if (s.stage === "running") return { ok: true, already: true };
  if (s.stage === "done") throw bad("The launch already finished.");
  if (!s.verifierLive) throw bad("The verifier is not deployed yet.");
  if (!s.plans) throw bad("OlympusPlans is not deployed yet.");
  if (!s.helperFunded) throw bad("The launch helper has not received its ETH and USDG yet.");
  write("run.json", { state: "queued", at: new Date().toISOString() });
  write("request.json", { treasury: s.treasury, plans: s.plans, plansTx: s.plansTx, at: Date.now() });
  return { ok: true };
}
