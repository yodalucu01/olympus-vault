// Support chat for the Olympus site. A visitor talks to Claude first; Claude can look up a vault's plan and payments on
// chain (read-only tools). "Talk to a person" hands the conversation to the team, who reply from the admin inbox.
// Refunds and payment fixes are decided by a person only; the assistant never promises them.
//
// Olympus fix: a global daily spend cap (OLYMPUS_SUPPORT_DAILY_USD, default $5, estimated from each answer's usage
// tokens), per-client limits on every route, a global cap on new conversations, conversations deleted after
// OLYMPUS_SUPPORT_TTL_DAYS (default 30) and capped in number, and admin password attempts rate-limited before the
// (deliberately slow) scrypt check runs.
import Anthropic from "@anthropic-ai/sdk";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { getAddress, isHash, decodeEventLog } from "viem";
import { SITE } from "./config.mjs";
import { store } from "./store.mjs";
import { pub } from "./chain.mjs";
import { onChain, homeChain } from "./chains.mjs";
import { PLANS, PLANS_FROM, SUBSCRIBED, plan } from "./hosted.mjs";
import { Limiter } from "./limits.mjs";
import { faqReply } from "./faq.mjs";

const S = store("support.json", { convs: {}, spend: { day: "", usd: 0 } });
let D = S.read();
const save = () => S.write(D);
const MAX_TEXT = 2000, MAX_AI_TURNS = 40;
const usdg = (v) => `${Number(v) / 1e6} USDG`;
const DAILY_USD = () => Number(process.env.OLYMPUS_SUPPORT_DAILY_USD ?? 5);
const TTL_MS = () => Number(process.env.OLYMPUS_SUPPORT_TTL_DAYS ?? 30) * 86_400_000;
const MAX_CONVS = () => Number(process.env.OLYMPUS_SUPPORT_MAX_CONVS ?? 5000);
export const MODEL = "claude-opus-5-5";
// Claude Opus 5.5 list prices, dollars per million tokens (cache writes at 1.25x input)
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };

// ---------------------------------------------------------------- limits (per client, in memory, size-capped)
const L = {
  start: new Limiter({ max: 8, perMs: 3600_000 }), send: new Limiter({ max: 30, perMs: 600_000 }), human: new Limiter({ max: 10, perMs: 3600_000 }),
  poll: new Limiter({ max: 240, perMs: 600_000 }), startAll: new Limiter({ max: Number(process.env.OLYMPUS_SUPPORT_STARTS_PER_HOUR || 300), perMs: 3600_000 }),
  admin: new Limiter({ max: 5, perMs: 900_000, message: "too many admin password tries; wait 15 minutes" }),
  adminAll: new Limiter({ max: 30, perMs: 900_000, message: "too many admin password tries; wait 15 minutes" }),
};
export const _limits = L;

// ---------------------------------------------------------------- spend
const today = () => new Date().toISOString().slice(0, 10);
export function spentToday() { if (D.spend?.day !== today()) D.spend = { day: today(), usd: 0 }; return D.spend.usd; }
export function costOf(u = {}) {
  return ((u.input_tokens || 0) * PRICE.input + (u.output_tokens || 0) * PRICE.output + (u.cache_read_input_tokens || 0) * PRICE.cacheRead + (u.cache_creation_input_tokens || 0) * PRICE.cacheWrite) / 1e6;
}
// Olympus fix: answers in flight reserve their worst case (max output + estimated input), so parallel chats can't
// push the day past the cap before their usage is counted.
let reserved = 0;
const worstCase = (messages) => costOf({ input_tokens: Math.ceil(JSON.stringify(messages).length / 3) + 4000, output_tokens: 2000 });
function addSpend(usage) { spentToday(); D.spend.usd = +(D.spend.usd + costOf(usage)).toFixed(6); }

/// Deletes conversations older than the TTL, and the oldest ones beyond the cap.
export function cleanup(now = Date.now()) {
  let n = 0;
  for (const [id, c] of Object.entries(D.convs)) if (now - c.updated > TTL_MS()) { delete D.convs[id]; n++; }
  const all = Object.values(D.convs).sort((a, b) => a.updated - b.updated);
  for (const c of all.slice(0, Math.max(0, all.length - MAX_CONVS()))) { delete D.convs[c.id]; n++; }
  if (n) save();
  return n;
}
setInterval(() => cleanup(), 3600_000).unref();

// ---------------------------------------------------------------- the assistant
const SYSTEM = () => `You are the support assistant on ${SITE.replace(/^https?:\/\//, "")}, the website of Olympus Vault. Answer in the visitor's language, briefly and plainly.

What Olympus is:
- Olympus Vault: a desktop app that makes a 24-word seed and post-quantum keys (ML-DSA-65, SLH-DSA, ML-KEM-768) on an offline computer. Approvals leave as animated QR codes.
- Each user deploys their own OlympusVault contract on Robinhood Chain (chain id 4663) holding USDG, or on another supported network. The contract checks the owner's proof on chain, in one of three modes: fast (hash chain with commit and reveal), strict (Winternitz one-time signatures), or NIST (the vault's ML-DSA-65 signature, verified in full by the contract through OlympusMLDSA65 after a one-time on-chain key setup). In fast and strict mode the ML-DSA-65 signature is checked by the companion before relaying.
- olympus-vault-cli (command "olympus") is the online companion: relayer, agents, guardian, dashboard.
- Plans, per vault: Core is free (offline vault and post-quantum keys). Guardian Pro is 19 USDG a month or 190 USDG a year, and adds AI agents (scheduled payments, x402) and the 24/7 hosted Guardian. Team is 79 USDG a month or 790 a year. Pay at ${SITE}/subscribe/ in USDG on Robinhood Chain; the plan starts as soon as the payment confirms.
- Payment contract ${PLANS() || "(not announced yet)"}, no admin. Payments go straight to the treasury.
- For the hosted Guardian: set the vault's guardian to the hosted guardian address shown on the subscribe page (in the vault app), then save rules there by signing with the vault's cold address (the address it evacuates to). Only the cold address can set rules.
- The contracts have not had an external audit yet; say so if asked about safety.

How to help with payments: use the lookup tools to check what the chain says before answering. Say exactly what you found.

Hard rules:
- Never ask for or accept a seed phrase, private key, password or backup share. If someone offers one, tell them not to share it with anyone, including Olympus.
- You cannot move funds, refund, extend a plan or change anything. Refunds, missing or wrong payments and anything you cannot settle go to a person: tell the visitor to press "Talk to a person" and that the team will reply in this chat.
- Don't give investment advice. Don't invent features, prices, dates or numbers.`;

const TOOLS = [
  { name: "vault_plan", description: "Look up a vault's current plan (none, Guardian Pro or Team), when it ends, and every payment made for it on chain, read from the OlympusPlans contract on Robinhood Chain.", strict: true,
    input_schema: { type: "object", properties: { vault: { type: "string", description: "The vault contract address, 0x followed by 40 hex characters" } }, required: ["vault"], additionalProperties: false } },
  { name: "payment_tx", description: "Look up a transaction hash on Robinhood Chain: whether it succeeded, and whether it paid for an Olympus plan (which vault, how much, until when).", strict: true,
    input_schema: { type: "object", properties: { hash: { type: "string", description: "Transaction hash, 0x followed by 64 hex characters" } }, required: ["hash"], additionalProperties: false } },
];

const home = (fn) => onChain(homeChain(), fn);
export async function runTool(name, input) {
  if (name === "vault_plan") {
    let vault;
    try { vault = getAddress(String(input.vault).toLowerCase()); } catch { return "That is not a valid address."; }
    const p = await plan(vault);
    if (!PLANS()) return JSON.stringify({ vault, plan: p.name, payments: [], note: "the plans contract is not announced yet" });
    const pays = await home(async () => {
      const head = await pub.getBlockNumber(), out = [];
      // at most 20 chunks per lookup, newest first, so one question can't scan the whole chain
      for (let to = head, i = 0; to >= PLANS_FROM() && i < 20; i++) {
        const from = to - 1_999_999n > PLANS_FROM() ? to - 1_999_999n : PLANS_FROM();
        for (const l of await pub.getLogs({ address: PLANS(), event: SUBSCRIBED, args: { vault }, fromBlock: from, toBlock: to }))
          out.push({ tx: l.transactionHash, payer: l.args.payer, plan: l.args.plan === 2 ? "Team" : "Guardian Pro", yearly: l.args.yearly, periods: Number(l.args.periods), amount: usdg(l.args.amount), until: new Date(Number(l.args.until) * 1000).toISOString() });
        if (from === PLANS_FROM()) break;
        to = from - 1n;
      }
      return out;
    });
    return JSON.stringify({ vault, plan: p.name, until: p.until ? new Date(p.until * 1000).toISOString() : null, payments: pays });
  }
  if (name === "payment_tx") {
    if (!isHash(input.hash)) return "That is not a transaction hash.";
    const r = await home(() => pub.getTransactionReceipt({ hash: input.hash })).catch(() => null);
    if (!r) return "No such transaction on Robinhood Chain (yet). It may be pending, on another network, or mistyped.";
    const pay = r.logs.filter((l) => PLANS() && l.address.toLowerCase() === PLANS().toLowerCase()).map((l) => { try { return decodeEventLog({ abi: [SUBSCRIBED], data: l.data, topics: l.topics }).args; } catch { return null; } }).filter(Boolean);
    return JSON.stringify({ status: r.status, to: r.to, block: Number(r.blockNumber), planPayment: pay.length ? { vault: pay[0].vault, payer: pay[0].payer, amount: usdg(pay[0].amount), until: new Date(Number(pay[0].until) * 1000).toISOString() } : null });
  }
  return "Unknown tool.";
}

let client = null;
const anthropic = () => (client ??= new Anthropic()); // ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN from the environment
/// For tests: a stand-in client with beta.messages.create().
export const _setClient = (c) => { client = c; };
const BUSY = "The assistant is busy right now. Try again in a minute, or press \"Talk to a person\".";
const CAPPED = "The assistant has answered all it can for today. Press \"Talk to a person\" and the team will reply here.";

async function aiReply(conv) {
  if (!client && !process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) { const last = conv.ai[conv.ai.length - 1]; return faqReply(typeof last?.content === "string" ? last.content : ""); }
  const messages = conv.ai;
  for (let step = 0; step < 6; step++) {
    const hold = worstCase(messages);
    if (spentToday() >= DAILY_USD() || (reserved > 0 && spentToday() + reserved + hold > DAILY_USD())) return CAPPED;
    reserved += hold;
    let res;
    try {
      res = await anthropic().beta.messages.create({
        model: MODEL, max_tokens: 2000, system: SYSTEM(),
        cache_control: { type: "ephemeral" }, output_config: { effort: "low" },
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        tools: TOOLS, messages,
      });
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) return BUSY;
      if (e instanceof Anthropic.AuthenticationError) return "The assistant isn't available right now. Press \"Talk to a person\" and the team will reply here.";
      if (e instanceof Anthropic.APIError) return "The assistant had a problem answering. Press \"Talk to a person\" and the team will reply here.";
      throw e;
    } finally { reserved -= hold; }
    addSpend(res.usage);
    messages.push({ role: "assistant", content: res.content });
    if (res.stop_reason === "refusal") return "I can't help with that here. Press \"Talk to a person\" and the team will reply in this chat.";
    if (res.stop_reason !== "tool_use") return res.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim() || "…";
    const results = [];
    for (const b of res.content.filter((x) => x.type === "tool_use")) {
      let out;
      try { out = await runTool(b.name, b.input); } catch (e) { out = `Lookup failed: ${e.shortMessage || e.message}`; }
      results.push({ type: "tool_result", tool_use_id: b.id, content: out });
    }
    messages.push({ role: "user", content: results });
  }
  return "I couldn't finish that. Press \"Talk to a person\" and the team will reply here.";
}

// ---------------------------------------------------------------- visitor API
const pubView = (c) => ({ id: c.id, status: c.status, messages: c.messages });
function get(id, token) {
  const c = D.convs[String(id)];
  if (!c || typeof token !== "string" || token.length !== c.token.length || !timingSafeEqual(Buffer.from(token), Buffer.from(c.token))) throw new Error("conversation not found");
  return c;
}

export function start(ip) {
  L.start.hit(ip); L.startAll.hit("all");
  cleanup();
  const id = randomBytes(6).toString("hex"), token = randomBytes(18).toString("hex");
  D.convs[id] = { id, token, created: Date.now(), updated: Date.now(), status: "ai", email: null, aiTurns: 0, unread: false,
    messages: [{ from: "ai", text: "Hi, I'm the Olympus assistant. Ask me anything about the vault, plans or a payment. You can also talk to a person on the team.", at: Date.now() }], ai: [] };
  save();
  return { id, token, ...pubView(D.convs[id]) };
}

export async function send(ip, { id, token, text }) {
  L.send.hit(ip);
  const c = get(id, token);
  text = String(text || "").trim().slice(0, MAX_TEXT);
  if (!text) throw new Error("empty message");
  c.messages.push({ from: "user", text, at: Date.now() });
  c.updated = Date.now();
  if (c.status === "human" || c.status === "closed") { c.unread = true; save(); return pubView(c); }
  if (c.aiTurns >= MAX_AI_TURNS) { c.messages.push({ from: "ai", text: "This chat is long. Press \"Talk to a person\" to continue with the team.", at: Date.now() }); save(); return pubView(c); }
  c.aiTurns += 1;
  c.ai.push({ role: "user", content: text });
  const reply = await aiReply(c);
  c.messages.push({ from: "ai", text: reply, at: Date.now() });
  c.updated = Date.now();
  save();
  return pubView(c);
}

export function human(ip, { id, token, email }) {
  L.human.hit(ip);
  const c = get(id, token);
  if (email && /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(email)) c.email = String(email).slice(0, 254);
  if (c.status !== "human") {
    c.status = "human"; c.unread = true;
    c.messages.push({ from: "system", text: "You're now talking to the Olympus team. A person will reply in this chat" + (c.email ? ` (we may also write to ${c.email})` : "") + ". Keep this page open or come back later: the chat is saved in this browser.", at: Date.now() });
  }
  c.updated = Date.now(); save();
  return pubView(c);
}

export function poll(ip, { id, token }) { L.poll.hit(ip); return pubView(get(id, token)); }

// ---------------------------------------------------------------- admin (the team)
export function checkAdmin(header, ip = "?") {
  const hash = process.env.OLYMPUS_ADMIN_HASH; // "salt:hex" made by bin/admin-password.mjs
  const pw = String(header || "").replace(/^Bearer /, "");
  if (!hash || !pw) throw Object.assign(new Error("not allowed"), { status: 401 });
  // the limit is checked before scrypt runs, so guessing is slow and can't burn the CPU
  if (L.admin.blocked(ip) || L.adminAll.blocked("all")) throw Object.assign(new Error(L.admin.message), { status: 429 });
  const [salt, want] = hash.split(":");
  const got = scryptSync(pw, Buffer.from(salt, "hex"), 32);
  const w = Buffer.from(want || "", "hex");
  if (w.length !== got.length || !timingSafeEqual(got, w)) { L.admin.miss(ip); L.adminAll.miss("all"); throw Object.assign(new Error("not allowed"), { status: 401 }); }
}
export function adminList() {
  return Object.values(D.convs).sort((a, b) => b.updated - a.updated).slice(0, 200).map((c) => ({
    id: c.id, status: c.status, email: c.email, unread: c.unread, updated: c.updated, last: c.messages.at(-1)?.text.slice(0, 120), count: c.messages.length,
  }));
}
export function adminStats() { return { spentToday: spentToday(), dailyCap: DAILY_USD(), conversations: Object.keys(D.convs).length }; }
export function adminGet(id) { const c = D.convs[id]; if (!c) throw new Error("not found"); c.unread = false; save(); return { ...pubView(c), email: c.email }; }
export function adminReply(id, text) {
  const c = D.convs[id]; if (!c) throw new Error("not found");
  text = String(text || "").trim().slice(0, 4000); if (!text) throw new Error("empty");
  c.messages.push({ from: "team", text, at: Date.now() }); c.status = "human"; c.updated = Date.now(); c.unread = false; save();
  return pubView(c);
}
export function adminClose(id) { const c = D.convs[id]; if (!c) throw new Error("not found"); c.status = "closed"; c.messages.push({ from: "system", text: "The team closed this conversation. Start a new one any time.", at: Date.now() }); c.updated = Date.now(); save(); return pubView(c); }
/// For tests.
export const _data = () => D;
