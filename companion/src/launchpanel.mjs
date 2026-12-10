// The launch from the owner panel, with one wallet: the owner's own wallet signs both contract deployments (the ML-DSA-65
// verifier through the standard CREATE2 deployer, and OlympusPlans with the treasury fixed). Then a root systemd unit
// (olympus-launch.path) runs launch/contracts-only.mjs, which needs no key: Sourcify, /proof/evidence.json and the
// companion's OLYMPUS_PLANS. This module only builds unsigned transactions, checks receipts and drops a request file.
// It never holds a key and never sends a transaction.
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
const ERC20 = new ethers.Interface(["function balanceOf(address) view returns (uint256)", "function transfer(address to, uint256 amount) returns (bool)"]);

const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || ""));
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")); } catch { return d; } };
const write = (f, v) => { fs.mkdirSync(DIR, { recursive: true }); const p = path.join(DIR, f), t = p + ".tmp"; fs.writeFileSync(t, JSON.stringify(v, null, 1)); fs.renameSync(t, p); };
const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const hex = (n) => "0x" + BigInt(n).toString(16);
async function again(fn, n = 4) { let e; for (let i = 0; i < n; i++) { try { return await fn(); } catch (x) { e = x; await new Promise((r) => setTimeout(r, 800 * (i + 1))); } } throw e; }

const treasury = () => (isAddr(process.env.OLYMPUS_TREASURY) ? ethers.getAddress(process.env.OLYMPUS_TREASURY) : null);
// bytecode copied out of the root-only launch folder at install time (public data: the same as on GitHub)
const artifacts = () => { const a = read("artifacts.json", null); if (!a || !a.verifierInit || !a.plansBytecode) throw bad("The launch is not installed on this server yet.", 503); return a; };

function tail(file, n = 30) { try { return fs.readFileSync(path.join(DIR, file), "utf8").split("\n").filter(Boolean).slice(-n); } catch { return []; } }

/** Everything the panel shows about the launch, read from the chain and the launch folder. */
export async function status() {
  const t = treasury(), mine = read("owner.json", {}), run = read("run.json", {});
  const v = { treasury: t, explorer: EXPLORER, verifierAddress: MLDSA_ADDRESS, plans: mine.plans || null, plansTx: mine.plansTx || null, verifierTx: mine.verifierTx || null, run, log: tail("launch.log") };
  try { const code = await again(() => provider.getCode(MLDSA_ADDRESS)); v.verifierLive = !!code && code !== "0x"; } catch (e) { v.error = e.shortMessage || e.message; }
  v.stage = run.state === "done" ? "done" : run.state === "running" || run.state === "queued" ? "running" : run.state === "failed" ? "failed" : v.verifierLive && v.plans ? "ready" : "todo";
  return v;
}

/** The transactions the owner's wallet still has to sign, in order. Each is unsigned; the wallet signs it. */
export async function ownerTxs(wallet) {
  if (!isAddr(wallet)) throw bad("Connect the owner wallet first.");
  const t = treasury(); if (!t) throw bad("The launch is not configured on this server (treasury).", 503);
  const a = artifacts(), s = await status(), from = ethers.getAddress(wallet), list = [];
  if (!s.verifierLive) list.push({ id: "verifier", what: "Deploy the ML-DSA-65 verifier", tx: { to: CREATE2, value: "0x0", data: "0x" + "00".repeat(32) + a.verifierInit.replace(/^0x/, "") } });
  if (!s.plans) {
    const args = ethers.AbiCoder.defaultAbiCoder().encode(["address", "address"], [USDG, t]).slice(2);
    list.push({ id: "plans", what: "Deploy OlympusPlans (treasury " + t.slice(0, 6) + "…" + t.slice(-4) + ")", tx: { value: "0x0", data: a.plansBytecode + args } });
  }
  // check the wallet can pay the gas before the first signature
  if (list.length) {
    for (const x of list) { try { x.tx.gas = hex(((await provider.estimateGas({ from, ...x.tx, value: 0n })) * 13n) / 10n); } catch {} }
    const [myEth, fee] = await Promise.all([again(() => provider.getBalance(from)), again(() => provider.getFeeData())]);
    const need = list.reduce((n, x) => n + BigInt(x.tx.gas || "0x500000"), 0n) * ((fee.maxFeePerGas || fee.gasPrice || 0n) * 2n);
    if (myEth < need) throw bad(`Your wallet has ${ethers.formatEther(myEth)} ETH on Robinhood Chain and the two deployments need about ${ethers.formatEther(need)} for gas. Add a little ETH, then press Deploy again. Nothing was sent.`);
  }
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

/** Asks the root launch unit to finish (Sourcify, /proof, companion env). Refused until both contracts are on chain. */
export async function start() {
  const s = await status();
  if (s.stage === "running") return { ok: true, already: true };
  if (s.stage === "done") throw bad("The launch already finished.");
  if (!s.verifierLive) throw bad("The verifier is not deployed yet.");
  if (!s.plans) throw bad("OlympusPlans is not deployed yet.");
  write("run.json", { state: "queued", at: new Date().toISOString() });
  write("request.json", { mode: "contracts", treasury: s.treasury, plans: s.plans, plansTx: s.plansTx, at: Date.now() });
  return { ok: true };
}
