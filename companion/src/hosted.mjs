// Hosted Guardian (Guardian Pro). Olympus runs one guardian key for every vault that has Pro (a plan active in
// OlympusPlans, or the vault holding the token minimum) and whose on-chain guardian is that key.
// Olympus fix: rules for a vault can only be set by the vault's own cold address (evacuateTo, fixed by the vault's
// post-quantum signature and held by the owner). The original also let any wallet that ever paid for the vault's plan
// set them, and anyone can pay for any vault, so a stranger could force evacuations and cancel the owner's agents.
import { parseAbi, parseAbiItem, verifyMessage, getAddress, parseUnits, formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CONFIG, SITE, TOKEN_SYMBOL } from "./config.mjs";
import { pub, VAULT_ABI } from "./chain.mjs";
import { watch, guardianState } from "./guardian.mjs";
import { onChain, homeChain } from "./chains.mjs";
import { chainOfVault } from "./vaultkeys.mjs";
import { tokenAddress } from "./token.mjs";
// Plans, the token and their payments live on Robinhood Chain (or OLYMPUS_PLANS_CHAIN), whatever network the vault is
// on: a vault on another network subscribes there by its address. Reads of the vault itself go to its own network.
const home = (fn) => onChain(homeChain(), fn);

/// The OlympusPlans contract. Placeholder until it is deployed on Robinhood Chain: set OLYMPUS_PLANS.
export const PLANS = () => process.env.OLYMPUS_PLANS || null;
export const PLANS_FROM = () => BigInt(process.env.OLYMPUS_PLANS_FROM || "0");
const PLANS_ABI = parseAbi(["function active(address vault) view returns (uint8 plan, uint64 until)"]);
export const SUBSCRIBED = parseAbiItem("event Subscribed(address indexed vault, address indexed payer, uint8 plan, bool yearly, uint256 periods, uint256 amount, uint64 until)");
const NAME = { 0: "none", 1: "Guardian Pro", 2: "Team" };

export const hostedGuardian = () => (CONFIG.guardianKey ? privateKeyToAccount(CONFIG.guardianKey).address : null);

// Holding the Olympus token also gives Guardian Pro: the vault itself must hold at least OLYMPUS_HOLDER_MIN whole
// tokens. Read on chain every time, so there is nothing to claim, and it ends when the balance drops.
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)", "function symbol() view returns (string)"]);
let tokenMeta = null;
export const holder = (vault) => home(() => holderHere(vault));
async function holderHere(vault) {
  const TOKEN = tokenAddress();
  if (!TOKEN) return { holds: false, reason: "the token launches soon" };
  if (tokenMeta?.address !== TOKEN) {
    const [decimals, symbol] = await Promise.all([
      pub.readContract({ address: TOKEN, abi: ERC20, functionName: "decimals" }),
      pub.readContract({ address: TOKEN, abi: ERC20, functionName: "symbol" }).catch(() => TOKEN_SYMBOL),
    ]);
    tokenMeta = { address: TOKEN, decimals, symbol };
  }
  const min = parseUnits(String(process.env.OLYMPUS_HOLDER_MIN || "0"), tokenMeta.decimals);
  const bal = await pub.readContract({ address: TOKEN, abi: ERC20, functionName: "balanceOf", args: [vault] });
  return { holds: min > 0n && bal >= min, balance: formatUnits(bal, tokenMeta.decimals), min: formatUnits(min, tokenMeta.decimals), symbol: tokenMeta.symbol, token: TOKEN };
}

export const plan = (vault) => home(() => planHere(vault));
async function planHere(vault) {
  if (!PLANS()) return { plan: 0, name: NAME[0], until: 0 };
  const [p, until] = await pub.readContract({ address: PLANS(), abi: PLANS_ABI, functionName: "active", args: [vault] });
  return { plan: Number(p), name: NAME[Number(p)], until: Number(until) };
}

export const rulesMessage = (vault, r, ts) =>
  `Olympus hosted Guardian rules\nvault: ${vault.toLowerCase()}\nmax single: ${r.maxSingle || "none"}\nmax daily: ${r.maxDaily || "none"}\ntime: ${ts}`;

export async function setRules({ vault, maxSingle, maxDaily, ts, signature, chain }) {
  vault = getAddress(String(vault).toLowerCase());
  chain = chainOfVault(vault, chain);
  if (!Number.isFinite(Number(ts)) || Math.abs(Date.now() / 1000 - Number(ts)) > 600) throw new Error("the signed message is too old; sign again");
  const p = await plan(vault);
  const h = p.plan ? { holds: false } : await holder(vault).catch(() => ({ holds: false }));
  if (!p.plan && !h.holds) throw new Error("this vault has no Guardian Pro: no active plan, and it doesn't hold the token minimum");
  const cold = await onChain(chain, () => pub.readContract({ address: vault, abi: VAULT_ABI, functionName: "evacuateTo" })).catch(() => null);
  if (!cold || /^0x0{40}$/i.test(cold)) throw new Error("this vault has no cold address, so nobody can set hosted rules for it");
  const ok = await verifyMessage({ address: cold, message: rulesMessage(vault, { maxSingle, maxDaily }, ts), signature }).catch(() => false);
  if (!ok) throw new Error("rules can only be set by the vault's cold address (the address it evacuates to)");
  watch(vault, { maxSingle: maxSingle || null, maxDaily: maxDaily || null, unknownOwner: false }, chain);
  return status(vault, chain);
}

export async function status(vault, chain) {
  vault = getAddress(String(vault).toLowerCase());
  chain = chainOfVault(vault, chain);
  const [p, guardian, h] = await Promise.all([plan(vault).catch(() => ({ plan: 0, name: "none", until: 0 })), onChain(chain, () => pub.readContract({ address: vault, abi: VAULT_ABI, functionName: "guardian" })).catch(() => null), holder(vault).catch(() => ({ holds: false }))]);
  const g = guardianState(vault, chain);
  const hg = hostedGuardian();
  return {
    vault, chain, ...p, holder: h, pro: !!(p.plan || h.holds), hostedGuardian: hg, vaultGuardian: guardian,
    guardianIsHosted: !!(hg && guardian && guardian.toLowerCase() === hg.toLowerCase()),
    rules: g?.rules || null, tripped: !!g?.tripped, events: (g?.events || []).slice(0, 20),
  };
}

/// Only vaults with Guardian Pro and the hosted guardian set get watched.
// The hosted Guardian asks this on every poll: cached for a minute so a large watch list doesn't hammer the RPC.
const eligibleCache = new Map();
export async function eligible(vault, chain) {
  const k = `${chain}:${String(vault).toLowerCase()}`, hit = eligibleCache.get(k);
  if (hit && hit.until > Date.now()) return hit.ok;
  const s = await status(vault, chain).catch(() => null);
  const ok = !!(s && s.pro && s.guardianIsHosted);
  eligibleCache.set(k, { ok, until: Date.now() + (s ? 60_000 : 10_000) });
  if (eligibleCache.size > 5000) eligibleCache.delete(eligibleCache.keys().next().value);
  return ok;
}

/// Agents and the Guardian are part of Guardian Pro: a paid plan, or the vault holding the token minimum.
/// Core (free) is the offline vault and its post-quantum keys. Set OLYMPUS_REQUIRE_PLAN=0 to run them without a plan
/// (your own companion, test chains).
export async function requirePro(vault, _chain) {
  if (process.env.OLYMPUS_REQUIRE_PLAN === "0") return;
  vault = getAddress(String(vault).toLowerCase());
  const p = await plan(vault).catch(() => ({ plan: 0 }));
  if (p.plan) return;
  const h = await holder(vault).catch(() => ({ holds: false }));
  if (h.holds) return;
  throw new Error(`agents and the Guardian need Guardian Pro for this vault: subscribe at ${SITE}/subscribe/?vault=${vault}${tokenAddress() && h.min && h.min !== "0" ? `, or keep at least ${h.min} ${h.symbol} in the vault` : ""}`);
}
