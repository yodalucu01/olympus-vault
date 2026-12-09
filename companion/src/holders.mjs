// Holder access to the private holders-only GitHub repo (the main source repo is public). A holder signs one message with their wallet that names their GitHub
// username. If the wallet holds at least the minimum of the Olympus token, the server invites that username with read
// access. The server checks every wallet again every 5 minutes and removes access when the balance drops.
//
// Settings (.env): OLYMPUS_TOKEN (ERC-20; else the CA saved in the studio), OLYMPUS_HOLDER_MIN (whole tokens, required),
// OLYMPUS_TOKEN_RPC, GITHUB_HOLDERS_TOKEN, GITHUB_API, OLYMPUS_HOLDERS_REPO (comma-separated),
// OLYMPUS_HOLDERS_RECHECK_MS (default 5 min), OLYMPUS_HOLDER_HOLD_SECONDS (default 3600).
//
// Olympus fix: the gate stays closed unless OLYMPUS_HOLDER_MIN is above 0 (the original defaulted to 0, an open gate).
// Olympus fix: one balance can't unlock many GitHub accounts by moving tokens around:
//   - the wallet must have held the minimum both now and OLYMPUS_HOLDER_HOLD_SECONDS ago (tokens that just arrived don't count),
//   - one wallet <-> one username: a username held by another wallet with access is refused,
//   - a wallet that unlocked a username in the last 24 h can't switch to another,
//   - every wallet is re-checked every 5 minutes (was 30), and access goes as soon as the balance drops.
import { createPublicClient, http, parseAbi, verifyMessage, getAddress, parseUnits, formatUnits } from "viem";
import { CONFIG, TOKEN_SYMBOL } from "./config.mjs";
import { store } from "./store.mjs";
import { rpcOf, HOME } from "./chains.mjs";
import { tokenAddress } from "./token.mjs";

const S = store("holders.json", { wallets: {} });
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)", "function symbol() view returns (string)"]);
const repos = () => (process.env.OLYMPUS_HOLDERS_REPO || "yodalucu01/olympus-holders").split(",").map((r) => r.trim()).filter(Boolean);
const repoText = () => repos().join(" and "); // as it reads in the signed message
const GH = () => process.env.GITHUB_HOLDERS_TOKEN || "";
const MIN = () => String(process.env.OLYMPUS_HOLDER_MIN || "0").trim();
const HOLD_S = () => Number(process.env.OLYMPUS_HOLDER_HOLD_SECONDS ?? 3600);
const SWITCH_MS = 24 * 3600_000;
let client = null;
const chain = () => (client ??= createPublicClient({ transport: http(process.env.OLYMPUS_TOKEN_RPC || rpcOf(HOME) || CONFIG.rpc) }));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), "[holders]", ...a);

const GH_USER = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/;
export const claimMessage = (github, wallet, ts) =>
  `Olympus holders\nGive this GitHub account read access to ${repoText()}: ${github}\nWallet: ${String(wallet).toLowerCase()}\nTime: ${ts}`;

let meta = null;
async function token() {
  const address = tokenAddress();
  if (!address) return null;
  let min;
  try { min = MIN(); if (!/^\d+(\.\d+)?$/.test(min) || Number(min) <= 0) return null; } catch { return null; }
  if (meta?.address !== address) {
    const [decimals, symbol] = await Promise.all([chain().readContract({ address, abi: ERC20, functionName: "decimals" }), chain().readContract({ address, abi: ERC20, functionName: "symbol" }).catch(() => TOKEN_SYMBOL)]);
    meta = { address, decimals, symbol };
  }
  const m = parseUnits(min, meta.decimals);
  return m > 0n ? { ...meta, min: m } : null;
}
const balance = (wallet, blockNumber) => chain().readContract({ address: tokenAddress(), abi: ERC20, functionName: "balanceOf", args: [wallet], ...(blockNumber != null ? { blockNumber } : {}) });

/// The last block at or before unix time `t` (binary search; ~log2(height) block reads).
async function blockAt(t) {
  const head = await chain().getBlock();
  if (Number(head.timestamp) <= t) return head.number;
  let lo = 0n, hi = head.number;
  while (lo < hi) {
    const mid = (lo + hi + 1n) / 2n;
    const b = await chain().getBlock({ blockNumber: mid });
    if (Number(b.timestamp) <= t) lo = mid; else hi = mid - 1n;
  }
  return lo;
}

async function gh(method, path, body) {
  const r = await fetch(`${process.env.GITHUB_API || "https://api.github.com"}${path}`, {
    method, headers: { authorization: `Bearer ${GH()}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "olympus-holders" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 404 && method === "GET") return null;
  if (!r.ok && r.status !== 204) throw new Error(`GitHub said ${r.status}`);
  return r.status === 204 ? {} : r.json().catch(() => ({}));
}
async function invite(user) { for (const repo of repos()) await gh("PUT", `/repos/${repo}/collaborators/${user}`, { permission: "pull" }); }
async function revoke(user) {
  for (const repo of repos()) {
    await gh("DELETE", `/repos/${repo}/collaborators/${user}`).catch(() => {});
    const pending = (await gh("GET", `/repos/${repo}/invitations?per_page=100`).catch(() => [])) || [];
    for (const i of pending) if (i.invitee?.login?.toLowerCase() === user.toLowerCase()) await gh("DELETE", `/repos/${repo}/invitations/${i.id}`).catch(() => {});
  }
}

export async function status() {
  const t = await token().catch(() => null);
  return { open: !!(t && GH()), repo: repoText(), symbol: t?.symbol || null, min: t ? formatUnits(t.min, t.decimals) : null, token: t?.address || null, holdSeconds: HOLD_S(),
    note: t && GH() ? null : "Holder access opens at launch, when the token address is announced." };
}

const busy = new Set();
export async function claim({ github, wallet, ts, signature }) {
  const t = await token();
  if (!t || !GH()) throw new Error("Holder access opens at launch.");
  github = String(github || "").trim().replace(/^@/, "");
  if (!GH_USER.test(github)) throw new Error("That is not a valid GitHub username.");
  wallet = getAddress(String(wallet || "").toLowerCase());
  if (!Number.isFinite(+ts) || Math.abs(Date.now() - +ts) > 10 * 60_000) throw new Error("The signature is too old. Sign again.");
  if (!(await verifyMessage({ address: wallet, message: claimMessage(github, wallet, ts), signature }).catch(() => false))) throw new Error("The signature does not match this wallet.");
  if (busy.has(wallet)) throw new Error("A claim for this wallet is already running.");
  busy.add(wallet);
  try {
    const bal = await balance(wallet);
    if (bal < t.min) throw new Error(`This wallet holds ${formatUnits(bal, t.decimals)} ${t.symbol}; access needs at least ${formatUnits(t.min, t.decimals)}.`);
    if (HOLD_S() > 0) {
      const head = await chain().getBlock(); // the chain's clock, not this server's
      const then = await blockAt(Number(head.timestamp) - HOLD_S());
      const before = await balance(wallet, then).catch(() => 0n);
      if (before < t.min) throw new Error(`This wallet has to have held at least ${formatUnits(t.min, t.decimals)} ${t.symbol} for ${Math.round(HOLD_S() / 60)} minutes before it can claim. Try again later.`);
    }
    const user = await gh("GET", `/users/${github}`);
    if (!user || user.type !== "User") throw new Error("No GitHub user with that name.");
    const login = user.login, d = S.read();
    for (const [w, x] of Object.entries(d.wallets))
      if (w !== wallet && !x.revoked && x.github.toLowerCase() === login.toLowerCase()) throw new Error("That GitHub account already has access through another wallet.");
    const prev = d.wallets[wallet];
    if (prev && prev.github.toLowerCase() !== login.toLowerCase()) {
      if (Date.now() - prev.at < SWITCH_MS) throw new Error(`This wallet unlocked ${prev.github} less than 24 hours ago; it can switch to another account after that.`);
      if (!prev.revoked) await revoke(prev.github);
    }
    await invite(login);
    S.update((x) => { x.wallets[wallet] = { github: login, at: prev && prev.github.toLowerCase() === login.toLowerCase() ? prev.at : Date.now(), checked: Date.now(), revoked: false }; });
    log("access", login, wallet);
    return { ok: true, github: login, repo: repoText(), repos: repos(), invite: "https://github.com/notifications", invites: repos().map((r) => `https://github.com/${r}/invitations`) };
  } finally { busy.delete(wallet); }
}

/// Re-checks every holder; removes access below the minimum, gives it back when they hold again.
export async function recheck() {
  const t = await token().catch(() => null);
  if (!t || !GH()) return;
  for (const [wallet, w] of Object.entries(S.read().wallets)) {
    try {
      const ok = (await balance(wallet)) >= t.min;
      // a username another wallet now holds stays with that wallet
      const taken = Object.entries(S.read().wallets).some(([o, x]) => o !== wallet && !x.revoked && x.github.toLowerCase() === w.github.toLowerCase());
      if (!ok && !w.revoked) { await revoke(w.github); S.update((d) => { d.wallets[wallet].revoked = true; d.wallets[wallet].checked = Date.now(); }); log("revoked", w.github, wallet); }
      else if (ok && w.revoked && !taken) { await invite(w.github); S.update((d) => { d.wallets[wallet].revoked = false; d.wallets[wallet].checked = Date.now(); }); log("restored", w.github, wallet); }
      else S.update((d) => { d.wallets[wallet].checked = Date.now(); });
    } catch (e) { log("check failed", wallet, e.message); }
  }
}
let timer = null;
export function startRecheck() {
  if (timer || !GH()) return;
  timer = setInterval(() => recheck().catch(() => {}), +(process.env.OLYMPUS_HOLDERS_RECHECK_MS || 5 * 60_000));
  timer.unref();
}
