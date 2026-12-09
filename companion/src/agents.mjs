// Online agents. Each has its own hot key, and can only spend what the offline vault allowed it (on chain:
// daily cap, total cap, expiry, optional fixed recipient). Losing an agent key loses at most its allowance.
//   scheduled  pays a fixed amount to a fixed address every N seconds
//   x402       pays HTTP 402 invoices for an API it calls, within a per-invoice maximum and a per-call maximum
import { randomUUID } from "node:crypto";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { stringToHex, pad, isAddress, getAddress } from "viem";
import { CONFIG } from "./config.mjs";
import { store } from "./store.mjs";
import { pub, wallet, VAULT_ABI, remaining } from "./chain.mjs";
import { onChain } from "./chains.mjs";
import { chainOfVault } from "./vaultkeys.mjs";
import { safeFetch } from "./netguard.mjs";
const chainOf = (a) => a.chain ?? CONFIG.chainId;

const S = store("agents.json", { agents: [] });
const pub_ = ({ key, ...rest }) => rest; // never send keys to the dashboard

export const listAgents = () => S.read().agents.map(pub_);

const units = (v, what) => { const s = String(v ?? "").trim(); if (!/^\d+$/.test(s) || BigInt(s) <= 0n) throw new Error(`${what} must be a positive whole number of token units`); return s; };
const address = (v, what) => { if (!isAddress(String(v || ""), { strict: false })) throw new Error(`${what} must be an address`); return getAddress(String(v).toLowerCase()); };
const seconds = (v) => { const n = Number(v); if (!Number.isInteger(n) || n < 60) throw new Error("everySeconds must be a whole number, at least 60"); return n; };

export async function createAgent({ name, kind, vault, to, amount, everySeconds, maxPerInvoice, chain }) {
  if (!["scheduled", "x402"].includes(kind)) throw new Error("kind must be scheduled or x402");
  vault = address(vault, "vault");
  chain = chainOfVault(vault, chain); // the agent pays on the vault's network
  const a = { name: String(name || kind).slice(0, 40), kind, vault, chain, to: null, amount: null, everySeconds: null, maxPerInvoice: null };
  if (kind === "scheduled") Object.assign(a, { to: address(to, "to"), amount: units(amount, "amount"), everySeconds: seconds(everySeconds) });
  // Olympus fix: an x402 agent always has a per-invoice maximum (the original allowed none, leaving only the on-chain cap)
  else a.maxPerInvoice = units(maxPerInvoice, "maxPerInvoice (the most it may pay per invoice)");
  await (await import("./hosted.mjs")).requirePro(vault, chain);
  const key = generatePrivateKey();
  const full = { id: randomUUID().slice(0, 8), ...a, address: privateKeyToAccount(key).address, key, paused: false, lastRun: 0, history: [], created: Date.now() };
  S.update((d) => { d.agents.push(full); });
  return pub_(full);
}

/// Olympus fix: every field is checked (the original copied whatever the request sent).
export function updateAgent(id, patch) {
  return S.update((d) => {
    const a = d.agents.find((x) => x.id === id);
    if (!a) throw new Error("no such agent");
    if ("paused" in patch) a.paused = !!patch.paused;
    if ("name" in patch) a.name = String(patch.name || a.kind).slice(0, 40);
    if (a.kind === "scheduled") {
      if ("to" in patch) a.to = address(patch.to, "to");
      if ("amount" in patch) a.amount = units(patch.amount, "amount");
      if ("everySeconds" in patch) a.everySeconds = seconds(patch.everySeconds);
    } else if ("maxPerInvoice" in patch) a.maxPerInvoice = units(patch.maxPerInvoice, "maxPerInvoice");
    return pub_(a);
  });
}

const memo = (s) => pad(stringToHex(String(s).slice(0, 31)), { size: 32, dir: "right" });
const pay = (a, to, amount, note) => onChain(chainOf(a), () => payHere(a, to, amount, note));
async function payHere(a, to, amount, note) {
  const w = wallet(a.key);
  const hash = await w.writeContract({ address: a.vault, abi: VAULT_ABI, functionName: "agentPay", args: [to, BigInt(amount), memo(note)] });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`payment reverted (${hash})`);
  return hash;
}

function record(id, entry) {
  S.update((d) => {
    const a = d.agents.find((x) => x.id === id);
    if (!a) return;
    a.history.unshift({ at: Date.now(), ...entry });
    a.history = a.history.slice(0, 50);
    if (entry.ran) a.lastRun = Date.now();
  });
}

/// One pass of the scheduler: every scheduled agent that is due pays once, if its allowance still covers it.
export async function tick(log = console.log) {
  const { requirePro } = await import("./hosted.mjs");
  const pro = new Map();
  for (const a of S.read().agents) {
    if (a.kind !== "scheduled" || a.paused || !a.everySeconds) continue;
    if (Date.now() - a.lastRun < a.everySeconds * 1000) continue;
    const k = `${chainOf(a)}:${a.vault}`;
    if (!pro.has(k)) pro.set(k, await requirePro(a.vault, chainOf(a)).then(() => true, () => false));
    if (!pro.get(k)) continue;
    try {
      const left = await onChain(chainOf(a), () => remaining(a.vault, a.address));
      if (BigInt(left.today) < BigInt(a.amount)) { record(a.id, { ran: true, ok: false, note: "allowance does not cover this payment today" }); continue; }
      const tx = await pay(a, a.to, a.amount, `sched-${a.id}`);
      record(a.id, { ran: true, ok: true, tx, amount: a.amount, to: a.to });
      log(`agent ${a.name} paid ${a.amount} to ${a.to} (${tx})`);
    } catch (e) {
      record(a.id, { ran: true, ok: false, note: e.shortMessage || e.message });
    }
  }
}

/// x402-style fetch for an agent: on "402 Payment Required" with a JSON invoice
///   { "payTo": "0x…", "amount": "…", "asset": "<token address>", "invoice": "<id>", "chainId"?: <network> }
/// it pays through the vault and retries with  X-PAYMENT: <invoice>:<tx hash>.
/// Olympus fix: the caller must name `max`, the most this one call may pay (token units); the agent's own
/// maxPerInvoice and the on-chain allowance still apply on top. Only public hosts can be reached (see netguard.mjs).
export async function agentFetch(id, url, { max, method = "GET", body } = {}) {
  const a = S.read().agents.find((x) => x.id === id);
  if (!a || a.kind !== "x402") throw new Error("not an x402 agent");
  if (a.paused) throw new Error("agent is paused");
  const cap = units(max, "max (the most this call may pay)");
  await (await import("./hosted.mjs")).requirePro(a.vault, chainOf(a));
  const init = { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined };
  const res = await safeFetch(url, init);
  if (res.status !== 402) return { status: res.status, paid: null, body: res.text() };
  let inv; try { inv = res.json(); } catch { throw new Error("the 402 answer is not a JSON invoice"); }
  if (inv.chainId != null && Number(inv.chainId) !== chainOf(a)) throw new Error(`invoice is for network ${inv.chainId}, this agent pays on ${chainOf(a)}`);
  if (!/^\d+$/.test(String(inv.amount)) || BigInt(inv.amount) <= 0n) throw new Error("the invoice amount is not a positive number");
  const payTo = address(inv.payTo, "the invoice's payTo");
  const allowance = await onChain(chainOf(a), () => pub.readContract({ address: a.vault, abi: VAULT_ABI, functionName: "allowances", args: [a.address] }));
  if (String(inv.asset).toLowerCase() !== String(allowance[0]).toLowerCase()) throw new Error("invoice is not in the token this agent's allowance is in");
  if (BigInt(inv.amount) > BigInt(a.maxPerInvoice)) throw new Error(`invoice ${inv.amount} is above this agent's limit ${a.maxPerInvoice}`);
  if (BigInt(inv.amount) > BigInt(cap)) throw new Error(`invoice ${inv.amount} is above this call's max ${cap}`);
  const invoice = String(inv.invoice || "").slice(0, 31);
  if (!/^[\w.:-]{1,31}$/.test(invoice)) throw new Error("the invoice id is missing or has odd characters");
  const tx = await pay(a, payTo, inv.amount, invoice);
  record(a.id, { ran: true, ok: true, tx, amount: String(inv.amount), to: payTo, note: `x402 ${new URL(url).host}` });
  const again = await safeFetch(url, { ...init, headers: { ...init.headers, "X-PAYMENT": `${invoice}:${tx}` } });
  return { status: again.status, paid: { tx, amount: String(inv.amount), to: payTo, invoice }, body: again.text() };
}
