// Guardian: watches each vault around the clock and calls evacuate() when a rule trips. evacuate() can only send
// everything to the address the offline vault fixed, and it cancels every agent allowance, so a stolen guardian key
// cannot steal; at worst it moves funds to the owner's own cold address early.
//
// Rules (per vault, all optional), in US dollars:
//   maxSingle     one outflow above this many dollars
//   maxDaily      total outflow in 24 h above this many dollars
//   unknownOwner  an owner action executed that this machine never relayed (someone else holds a proof)
// Olympus fix: outflows of every tracked asset count (all the network's stablecoins, its coin at the live price, the
// Olympus token and OLYMPUS_EVACUATE_TOKENS when priced), not just the main stablecoin. Payments to the vault's own
// cold address don't count.
// Olympus fix: after an evacuation the guardian re-arms itself as soon as funds come back (any tracked balance rises
// above what was left right after the evacuation), or when new rules are saved; the original stayed tripped forever.
import { parseAbiItem, parseAbi, getAddress } from "viem";
import { CONFIG } from "./config.mjs";
import { store } from "./store.mjs";
import { pub, wallet, VAULT_ABI, decodeVault, actionOfInput } from "./chain.mjs";
import { onChain, stablesOf, homeChain, nativeOf, NATIVE } from "./chains.mjs";
import { chainOfVault } from "./vaultkeys.mjs";
import { wasRelayed } from "./relayed.mjs";
import { tokenAddress } from "./token.mjs";
import { nativeUsd, tokenUsd, toMicroUsd, usdToMicro, microToUsd } from "./prices.mjs";

const S = store("guardian.json", { vaults: {} });
const key = (vault, chain) => `${Number(chain ?? chainOfVault(vault))}:${getAddress(String(vault).toLowerCase())}`;
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)", "function symbol() view returns (string)"]);
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

const cleanRule = (v) => (v == null || v === "" || v === false ? null : (usdToMicro(v), String(v).replace(/^\$/, "")));
export function watch(vault, rules, chain) {
  const k = key(vault, chain);
  const r = { maxSingle: cleanRule(rules.maxSingle), maxDaily: cleanRule(rules.maxDaily), unknownOwner: !!rules.unknownOwner };
  return S.update((d) => {
    const v = d.vaults[k] || { from: null, outflows: [], events: [], tripped: false, pending: null, snapshot: null };
    v.rules = r; v.rulesAt = Date.now();
    // a pending evacuation keeps retrying (it only moves funds to the owner's cold address); saving rules re-arms the watch
    if (v.tripped) { v.tripped = false; v.snapshot = null; event(v, { kind: "rearmed", note: "new rules saved" + (v.pending ? "; the pending evacuation keeps retrying" : "") }); }
    d.vaults[k] = v;
    return v;
  });
}
export const guardianState = (vault, chain) => S.read().vaults[key(vault, chain)] || null;

function event(v, e) { v.events.unshift({ at: Date.now(), ...e }); v.events = v.events.slice(0, 100); }

// ---------------------------------------------------------------- the assets a vault's guardian tracks
const metaCache = new Map();
async function tracked(chain) {
  const list = stablesOf(chain).map((a) => ({ ...a, kind: "stable" }));
  const extra = String(process.env.OLYMPUS_EVACUATE_TOKENS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const tok = Number(chain) === homeChain() ? tokenAddress() : null;
  for (const address of [...(tok ? [tok] : []), ...extra]) {
    if (list.some((x) => x.address.toLowerCase() === address.toLowerCase())) continue;
    const ck = `${chain}:${address.toLowerCase()}`;
    if (!metaCache.has(ck)) {
      const [decimals, symbol] = await Promise.all([pub.readContract({ address, abi: ERC20, functionName: "decimals" }).catch(() => 18), pub.readContract({ address, abi: ERC20, functionName: "symbol" }).catch(() => "TOKEN")]);
      metaCache.set(ck, { address: getAddress(address), symbol, decimals: Number(decimals), kind: "token" });
    }
    list.push(metaCache.get(ck));
  }
  return list;
}
/// Every token the Guardian moves out (the network's coin always goes too).
export const evacuees = async (chain) => (await tracked(chain)).map((a) => a.address);

async function balances(vault, assets) {
  const out = {};
  await Promise.all(assets.map(async (a) => { out[a.address.toLowerCase()] = (await pub.readContract({ address: a.address, abi: ERC20, functionName: "balanceOf", args: [vault] }).catch(() => 0n)).toString(); }));
  out.native = (await pub.getBalance({ address: vault })).toString();
  return out;
}

async function evacuate(vault, v, why, log, chain) {
  if (v.tripped) return;
  v.tripped = true;
  if (v.pending !== why) event(v, { kind: "trip", note: why });
  v.pending = why; // kept until an evacuation succeeds, so a failed attempt is retried on every pass
  try {
    const assets = await tracked(chain);
    const w = wallet(CONFIG.guardianKey);
    const hash = await w.writeContract({ address: vault, abi: VAULT_ABI, functionName: "evacuate", args: [assets.map((a) => a.address)] });
    const r = await pub.waitForTransactionReceipt({ hash });
    event(v, { kind: "evacuated", ok: r.status === "success", tx: hash });
    if (r.status === "success") { v.pending = null; v.snapshot = await balances(vault, assets); v.evacuatedAt = Date.now(); }
    else v.tripped = false;
    log(`guardian evacuated ${vault}: ${why} (${hash})`);
  } catch (e) {
    v.tripped = false; // try again next pass
    event(v, { kind: "evacuate-failed", note: e.shortMessage || e.message });
  }
}

/// One pass over all watched vaults: read new logs since the last block seen, apply the rules.
export async function scan(log = console.log) {
  const d = S.read();
  const heads = new Map(), done = {};
  for (const [k, v] of Object.entries(d.vaults)) {
    const [c, vault] = k.split(":"), chain = Number(c);
    try { await onChain(chain, () => scanOne(vault, v, chain, heads, log)); }
    catch (e) { log(`guardian: ${vault} on chain ${chain}: ${e.shortMessage || e.message}`); }
    done[k] = v;
  }
  // merge back: rules saved while this pass ran win (and their re-arm with them)
  S.update((cur) => {
    for (const [k, v] of Object.entries(done)) {
      const disk = cur.vaults[k];
      if (!disk) continue;
      if (disk.rulesAt !== v.rulesAt) { v.rules = disk.rules; v.rulesAt = disk.rulesAt; v.tripped = disk.tripped; v.pending = disk.pending; v.snapshot = disk.snapshot; const seen = new Set(v.events.map((e) => `${e.at}:${e.kind}`)); v.events = [...v.events, ...disk.events.filter((e) => !seen.has(`${e.at}:${e.kind}`))].sort((a, b) => b.at - a.at).slice(0, 100); }
      cur.vaults[k] = v;
    }
  });
}

async function outflowsOf(vault, chain, assets, from, head, own) {
  const cold = String(await pub.readContract({ address: vault, abi: VAULT_ABI, functionName: "evacuateTo" }).catch(() => "")).toLowerCase();
  const byAddr = Object.fromEntries(assets.map((a) => [a.address.toLowerCase(), a]));
  const out = [];
  const logs = await pub.getLogs({ address: assets.map((a) => a.address), event: TRANSFER, args: { from: vault }, fromBlock: from, toBlock: head });
  for (const l of logs) out.push({ asset: byAddr[l.address.toLowerCase()], amount: l.args.value, to: l.args.to, tx: l.transactionHash, block: l.blockNumber });
  // the network's coin leaves through owner transfers (decoded from the transaction) and agent payments
  const native = { address: NATIVE, symbol: nativeOf(chain), decimals: 18, kind: "native" };
  for (const { e, l } of own) {
    if (e.eventName === "AgentPaid" && e.args.token.toLowerCase() === NATIVE.toLowerCase()) out.push({ asset: native, amount: e.args.amount, to: e.args.to, tx: l.transactionHash, block: l.blockNumber });
    if (e.eventName === "Executed" && e.args.ok && Number(e.args.kind) === 1) {
      const tx = await pub.getTransaction({ hash: l.transactionHash }).catch(() => null);
      const act = tx && actionOfInput(tx.input);
      if (act?.kind === 1) {
        const d = act.data.replace(/^0x/, "");
        if (("0x" + d.slice(24, 64)).toLowerCase() === NATIVE.toLowerCase()) out.push({ asset: native, amount: BigInt("0x" + d.slice(128, 192)), to: getAddress("0x" + d.slice(88, 128)), tx: l.transactionHash, block: l.blockNumber });
      }
    }
  }
  return out.filter((o) => o.to.toLowerCase() !== cold).sort((a, b) => Number(a.block - b.block));
}

async function usdOf(o, chain) {
  if (o.asset.kind === "stable") return toMicroUsd(o.amount, o.asset.decimals, 1);
  const price = o.asset.kind === "native" ? await nativeUsd(nativeOf(chain)) : tokenUsd(o.asset.address);
  return price ? toMicroUsd(o.amount, o.asset.decimals, price) : null;
}

async function scanOne(vault, v, chain, heads, log) {
  if (!heads.has(chain)) heads.set(chain, await pub.getBlockNumber());
  const head = heads.get(chain);
  // hosted mode: only vaults with Guardian Pro whose guardian is ours
  if (CONFIG.hosted && !(await (await import("./hosted.mjs")).eligible(vault, chain))) return;
  const assets = await tracked(chain);
  // re-arm once funds are back after an evacuation
  if (v.tripped && !v.pending && v.snapshot) {
    const now = await balances(vault, assets);
    if (Object.entries(now).some(([k, b]) => BigInt(b) > BigInt(v.snapshot[k] || 0))) {
      v.tripped = false; v.snapshot = null; v.outflows = [];
      event(v, { kind: "rearmed", note: "funds are back in the vault" });
      log(`guardian re-armed for ${vault}`);
    }
  }
  const from = v.from == null ? head : BigInt(v.from) + 1n;
  if (from > head) return;
  const ownRaw = await pub.getLogs({ address: vault, fromBlock: from, toBlock: head });
  const own = ownRaw.map((l) => { try { return { e: decodeVault(l), l }; } catch { return null; } }).filter(Boolean);
  const outs = await outflowsOf(vault, chain, assets, from, head, own);
  v.from = head.toString();
  if (v.pending && !v.tripped) await evacuate(vault, v, v.pending, log, chain);
  const now = Date.now();
  const maxSingle = v.rules?.maxSingle ? usdToMicro(v.rules.maxSingle) : null, maxDaily = v.rules?.maxDaily ? usdToMicro(v.rules.maxDaily) : null;
  for (const o of outs) {
    const usd = await usdOf(o, chain);
    event(v, { kind: "outflow", asset: o.asset.symbol, amount: o.amount.toString(), usd: usd == null ? null : microToUsd(usd), to: o.to, tx: o.tx });
    if (usd == null) continue; // no price known: shown, evacuated with the rest, not counted in dollars
    v.outflows.push({ at: now, usd: usd.toString(), tx: o.tx });
    if (maxSingle != null && usd > maxSingle) await evacuate(vault, v, `single outflow $${microToUsd(usd)} (${o.asset.symbol}) above $${v.rules.maxSingle}`, log, chain);
  }
  v.outflows = v.outflows.filter((o) => now - o.at < 86_400_000);
  const day = v.outflows.reduce((s, o) => s + BigInt(o.usd), 0n);
  if (maxDaily != null && day > maxDaily) await evacuate(vault, v, `24 h outflow $${microToUsd(day)} above $${v.rules.maxDaily}`, log, chain);
  for (const { e, l } of own) {
    if (e.eventName === "Executed" && v.rules?.unknownOwner && !CONFIG.hosted && !wasRelayed(vault, e.args.actionHash, chain))
      await evacuate(vault, v, `owner action ${e.args.actionHash} was not relayed by this machine`, log, chain);
    if (e.eventName === "Evacuated") event(v, { kind: "evacuated-onchain", tx: l.transactionHash });
  }
}
