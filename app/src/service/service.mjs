// The vault service: every app function lives here. It runs in a worker thread of the Electron main process (so the
// window never freezes on post-quantum math) and, unchanged, inside the headless test. It has no network code at all.
//
// On disk (the app's userData folder) there is one file, vault.olympus: two sealed slots (password-encrypted with the
// core's sealLocal). One slot is the real vault, the other is the decoy opened by the duress password, or random filler
// when no duress password was set, so the file never shows whether a decoy exists. A small lockout.json counts wrong
// passwords so the delay survives a restart.
import * as C from "../../core/index.mjs";
import * as F from "./fastcore.mjs";
import { NETWORKS, networkOf, tokenMeta, NATIVE } from "./networks.mjs";
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { webcrypto } from "node:crypto";

const ZERO = "0x" + "00".repeat(20);
const MIN_PW = 8;
const KEEP_BUNDLES = 40;

export class UserError extends Error {}
const fail = (m) => { throw new UserError(m); };

/// "0xAbC…" with spaces or line breaks pasted in it -> checksummed address, or an error naming the field.
export function addr(v, field = "address", { allowZero = false } = {}) {
  const s = String(v ?? "").replace(/\s+/g, "");
  if (!/^0x[0-9a-fA-F]{40}$/.test(s)) fail(`${field}: not an address (0x followed by 40 hex characters)`);
  if (!allowZero && /^0x0{40}$/i.test(s)) fail(`${field}: the zero address can't be used here`);
  return C.checksum(s);
}

/// Text from a QR scan, a pasted block or a file: Olympus frames (one per line, any order) or JSON.
export function parsePayload(text) {
  const s = String(text ?? "").trim();
  if (!s) fail("nothing to read");
  const lines = s.split(/\s+/).filter((l) => l.startsWith("OLY1/"));
  if (lines.length) {
    const col = C.frameCollector(); let r;
    for (const l of lines) r = col.add(l);
    if (!r.done) fail(`only ${r.have} of ${r.total} frames: scan or paste the rest`);
    return r.value;
  }
  if (/^0x[0-9a-fA-F\s]{40,}$/.test(s)) return { type: "address", vault: s };
  try { return JSON.parse(s); } catch { fail("this is neither Olympus QR frames nor a JSON file"); }
}

export function createService({ dataDir, onProgress = () => {}, now = () => Date.now(), random = (n) => webcrypto.getRandomValues(new Uint8Array(n)), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  mkdirSync(dataDir, { recursive: true });
  const FILE = join(dataDir, "vault.olympus"), LOCK = join(dataDir, "lockout.json");
  let pending = null;   // { words, confirmed, challenge } between "new seed" / "restore" and "create"
  let S = null;         // the unlocked session: { slot, password, entropy, master, keys, data, trees, drafts }
  const progress = (task, pct, label) => onProgress({ task, pct, label });

  // ---------------------------------------------------------------- file
  const readFile = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null);
  const writeAtomic = (path, text) => { writeFileSync(path + ".tmp", text, { mode: 0o600 }); renameSync(path + ".tmp", path); };
  const seal = (password, obj) => C.sealLocal(password, obj, random(16), random(24));
  function save() {
    const f = readFile();
    f.slots[S.slot] = seal(S.password, S.data);
    writeAtomic(FILE, JSON.stringify(f));
  }
  const lockout = () => { try { return JSON.parse(readFileSync(LOCK, "utf8")); } catch { return { fails: 0, until: 0 }; } };
  const setLockout = (l) => writeAtomic(LOCK, JSON.stringify(l));

  const need = () => S || fail("the vault is locked");
  const mnemonic = () => C.mnemonicFromEntropy(S.entropy);
  const st = () => need().data.state;
  const meta = () => tokenMeta(st().chainId, S.data.tokens);
  function treeOf(epoch) {
    const key = `${epoch}:${st().wotsHeight}`;
    if (!S.trees.has(key)) S.trees.set(key, C.wotsTree(S.master, epoch, st().wotsHeight, (p) => progress("tree", p, "Building the one-time key tree")));
    return S.trees.get(key);
  }
  const pwCheck = (pw, field = "password") => { if (typeof pw !== "string" || pw.length < MIN_PW) fail(`${field}: at least ${MIN_PW} characters`); return pw; };

  // ---------------------------------------------------------------- views
  function overview() {
    const s = st(), net = networkOf(s.chainId), leaves = 1 << s.wotsHeight;
    const links = { left: s.chainLen - s.chainUsed, total: s.chainLen }, keys = { left: leaves - s.nextLeaf, total: leaves };
    return {
      label: s.label, chainId: s.chainId, network: net?.name || `chain ${s.chainId}`, native: net?.native || "ETH", assets: net?.assets || [],
      vault: s.vault, identity: s.identity, fingerprint: fingerprint(s.identity), mode: C.MODE_NAME[s.mode], pendingMode: S.data.pendingMode ?? null,
      nonce: s.nonce, epoch: s.epoch, links, keys, warnLinks: links.left <= Math.ceil(links.total / 10), warnKeys: keys.left <= Math.ceil(keys.total / 10),
      guardian: s.guardian, evacuateTo: s.evacuateTo, guardianArmed: !/^0x0{40}$/i.test(s.guardian), balances: S.data.balances || [], lastSync: S.data.lastSync || null,
      nistReady: !!S.data.nistReady, genesisReady: !!S.data.genesis, pendingRotation: S.data.pendingRotation || null,
      agents: S.data.agents || [], relayers: S.data.relayers || [], tokens: S.data.tokens || [], historyCount: s.history.length,
    };
  }
  const fingerprint = (id) => { const h = String(id).slice(2, 18).toUpperCase(); return h.match(/.{4}/g).join("-"); };

  // ---------------------------------------------------------------- the app functions
  const api = {
    status() {
      const l = lockout();
      return { exists: existsSync(FILE), unlocked: !!S, lockoutMs: Math.max(0, l.until - now()), fails: l.fails, overview: S ? overview() : null };
    },
    networks: () => NETWORKS,

    // 1. a new seed: 24 words, shown once; three random words must be typed back
    newSeed() {
      if (existsSync(FILE)) fail("a vault already exists on this computer");
      const words = C.newMnemonic().split(" "), picks = new Set();
      while (picks.size < 3) picks.add(random(1)[0] % 24);
      pending = { words: words.join(" "), confirmed: false, challenge: [...picks].sort((a, b) => a - b) };
      return { words, challenge: pending.challenge };
    },
    confirmSeed({ answers }) {
      if (!pending) fail("make a seed first");
      const w = pending.words.split(" ");
      for (const i of pending.challenge) if (String(answers?.[i] ?? "").trim().toLowerCase() !== w[i]) fail(`word #${i + 1} doesn't match: check your paper`);
      pending.confirmed = true;
      return { ok: true };
    },
    // 2. restore: the 24 words, or any 2 of the 3 Shamir shares
    restoreWords({ words }) {
      if (existsSync(FILE)) fail("a vault already exists on this computer");
      const m = String(words ?? "").trim().toLowerCase().split(/\s+/).join(" ");
      if (m.split(" ").length !== 24) fail("type all 24 words");
      if (!C.checkMnemonic(m)) fail("these 24 words are not a valid seed (a word or the order is wrong)");
      pending = { words: m, confirmed: true, restored: true };
      return { ok: true, fingerprint: fingerprint(C.keccakHex(C.masterFromMnemonic(m))) };
    },
    restoreShares({ a, b }) {
      if (existsSync(FILE)) fail("a vault already exists on this computer");
      const norm = (s, n) => {
        const x = Number(s?.x), words = String(s?.words ?? "").trim().toLowerCase().split(/\s+/).join(" ");
        if (![1, 2, 3].includes(x)) fail(`share ${n}: its number must be 1, 2 or 3`);
        if (!C.checkMnemonic(words)) fail(`share ${n}: these words are not a valid share`);
        return { x, words };
      };
      const A = norm(a, "A"), B = norm(b, "B");
      if (A.x === B.x) fail("use two different shares (their numbers differ)");
      const m = C.shamirJoin(A, B);
      pending = { words: m, confirmed: true, restored: true };
      return { ok: true };
    },

    // 1. create: keys, hash chain, one-time key tree, decoy, both slots sealed
    async create({ password, duressPassword, chainId = 4663, mode = "fast", guardian, evacuateTo, chainLen = 512, wotsHeight = 8, label = "Vault" }) {
      if (existsSync(FILE)) fail("a vault already exists on this computer");
      if (!pending?.confirmed) fail("confirm the seed words first");
      pwCheck(password);
      if (duressPassword) { pwCheck(duressPassword, "duress password"); if (duressPassword === password) fail("the duress password must differ from the password"); }
      if (!networkOf(chainId)) fail("pick one of the seven networks");
      const m = C.MODE[mode]; if (m !== 0 && m !== 1) fail("a new vault starts in fast or strict mode (NIST is switched on later)");
      chainLen = Number(chainLen); wotsHeight = Number(wotsHeight);
      if (!(chainLen >= 8 && chainLen <= 8192)) fail("chain length: 8 to 8192");
      if (!(wotsHeight >= 2 && wotsHeight <= 12)) fail("one-time key tree height: 2 to 12");
      const g = guardian ? addr(guardian, "guardian") : ZERO, e = evacuateTo ? addr(evacuateTo, "cold address") : ZERO;
      if ((g === ZERO) !== (e === ZERO)) fail("set both the Guardian and the cold address, or neither");

      const decoyWeight = duressPassword ? 0.42 : 0;
      const step = (from, span) => (p) => progress("create", from + span * p, null);
      const build = (words, from, span, labelText) => {
        progress("create", from, labelText + ": deriving ML-DSA-65, SLH-DSA-128s and ML-KEM-768 keys");
        const master = C.masterFromMnemonic(words), keys = C.deriveKeys(master);
        progress("create", from + span * 0.55, labelText + ": building the hash chain and the one-time key tree");
        const { st } = F.newVaultStateK({ master, keys, chainId: Number(chainId), mode: m, chainLen, wotsHeight, guardian: g, evacuateTo: e, label }, step(from + span * 0.55, span * 0.45));
        return { master, keys, st };
      };
      await sleep(0);
      const real = build(pending.words, 0, 0.86 - decoyWeight, "Your vault");
      const realData = { kind: "olympus-slot", v: 1, entropy: C.hex(C.entropyOf(pending.words)), keys: F.keysToHex(real.keys), state: real.st, balances: [], agents: [], relayers: [], tokens: [], bundles: {} };

      let other;
      if (duressPassword) {
        const dw = C.newMnemonic(), d = build(dw, 0.86 - decoyWeight, decoyWeight, "Decoy vault");
        d.st.vault = C.checksum(C.hex(random(20)));
        d.st.nonce = 3; d.st.chainUsed = 3;
        const t0 = now();
        d.st.history = [
          { t: t0 - 86400e3 * 2, nonce: 2, kind: 1, mode: "fast", ah: C.hex(random(32)), title: "Send" },
          { t: t0 - 86400e3 * 9, nonce: 1, kind: 1, mode: "fast", ah: C.hex(random(32)), title: "Send" },
          { t: t0 - 86400e3 * 15, nonce: 0, kind: 6, mode: "fast", ah: C.hex(random(32)), title: "Approve a relayer" },
        ];
        const net = networkOf(chainId), stable = net.assets[0];
        const decoyData = { kind: "olympus-slot", v: 1, entropy: C.hex(C.entropyOf(dw)), keys: F.keysToHex(d.keys), state: d.st, agents: [], relayers: [], tokens: [], bundles: {},
          balances: [{ symbol: stable.symbol, address: stable.address, decimals: stable.decimals, amount: String(C.parseUnits("12.48", stable.decimals)) },
            { symbol: net.native, address: NATIVE, decimals: 18, amount: String(C.parseUnits("0.0031", 18)) }],
          lastSync: { t: t0 - 86400e3 * 2, nonce: 3, epoch: 0 } };
        progress("create", 0.88, "Sealing the decoy slot");
        other = seal(duressPassword, decoyData);
      } else {
        progress("create", 0.88, "Sealing a filler slot");
        other = seal(C.hex(random(32)), { kind: "olympus-slot", v: 1, filler: C.hex(random(9000)) }); // same size class as a real slot
      }
      progress("create", 0.94, "Sealing your vault with the password");
      const mine = seal(password, realData);
      const realSlot = random(1)[0] & 1;
      const slots = realSlot ? [other, mine] : [mine, other];
      writeAtomic(FILE, JSON.stringify({ app: "olympus-vault", v: 1, slots }));
      S = { slot: realSlot, password, entropy: C.bytes(realData.entropy), master: real.master, keys: real.keys, data: realData, trees: new Map(), drafts: new Map() };
      pending = null;
      progress("create", 1, "Done");
      return overview();
    },

    // 4. password lock, duress password, growing delay after wrong passwords
    async unlock({ password }) {
      const f = readFile(); if (!f) fail("there is no vault on this computer yet");
      const l = lockout();
      if (l.until > now()) fail(`wait ${Math.ceil((l.until - now()) / 1000)} s before the next try`);
      progress("unlock", 0.1, "Checking the password");
      let opened = null, slot = -1;
      // Always try both slots, so the time taken doesn't tell which one opened.
      f.slots.forEach((box, i) => { try { const d = C.openLocal(String(password ?? ""), box); if (!opened && d.kind === "olympus-slot" && d.state) { opened = d; slot = i; } } catch {} });
      if (!opened) {
        const fails = l.fails + 1, delay = fails < 3 ? 0 : Math.min(300e3, 2 ** (fails - 3) * 5e3);
        setLockout({ fails, until: now() + delay });
        fail(delay ? `wrong password. Next try in ${Math.ceil(delay / 1000)} s` : "wrong password");
      }
      setLockout({ fails: 0, until: 0 });
      const keys = F.keysFromHex(opened.keys), entropy = C.bytes(opened.entropy);
      S = { slot, password: String(password), entropy, master: C.masterFromMnemonic(C.mnemonicFromEntropy(entropy)), keys, data: opened, trees: new Map(), drafts: new Map() };
      if (keys.identity.toLowerCase() !== String(opened.state.identity).toLowerCase()) { S = null; fail("the vault file is damaged (identity mismatch)"); }
      progress("unlock", 1, "Unlocked");
      return overview();
    },
    lock() {
      if (S) { S.master?.fill?.(0); S.entropy?.fill?.(0); S.keys.dsa.secretKey.fill(0); S.keys.slh.secretKey.fill(0); S.keys.kem.secretKey.fill(0); }
      S = null; pending = null;
      return { locked: true };
    },
    changePassword({ current, next }) {
      need();
      if (current !== S.password) fail("the current password is wrong");
      pwCheck(next, "new password");
      if (next === current) fail("the new password is the same as the current one");
      const f = readFile();
      // Must not equal the other slot's password, or one slot would become unreachable.
      try { C.openLocal(next, f.slots[1 - S.slot]); fail("pick a different password"); } catch (e) { if (e instanceof UserError) throw e; }
      S.password = next; save();
      return { ok: true };
    },
    overview: () => (need(), overview()),

    // 3. backup: words and Shamir shares, both need the password again
    backupWords({ password }) {
      need(); if (password !== S.password) fail("the password is wrong");
      return { words: mnemonic().split(" "), fingerprint: S.data.state.identity && fingerprint(S.data.state.identity) };
    },
    backupShares({ password }) {
      need(); if (password !== S.password) fail("the password is wrong");
      return { shares: C.shamirSplit(mnemonic(), random(32)).map((s) => ({ x: s.x, words: s.words.split(" ") })), fingerprint: fingerprint(S.data.state.identity) };
    },

    // 5. genesis: the deploy QR, then the vault address from the companion
    genesis() {
      need();
      if (!S.data.genesis) {
        progress("genesis", 0.05, "ML-DSA-65 and SLH-DSA-128s are signing the genesis (SLH-DSA takes about a minute)");
        S.data.genesis = F.makeGenesisK(S.keys, st());
        save();
      }
      const g = S.data.genesis;
      progress("genesis", 1, "Genesis ready");
      return { genesis: g, frames: C.toFrames(g), bytes: JSON.stringify(g).length, chainId: g.chain_id };
    },
    setVaultAddress({ input }) {
      need(); const s = st();
      let p = parsePayload(input);
      const v = addr(p.vault ?? p.address, "vault address");
      if (p.chain_id != null && Number(p.chain_id) !== s.chainId) fail(`this confirmation is for chain ${p.chain_id}, the vault is on ${s.chainId}`);
      if (p.identity && String(p.identity).toLowerCase() !== s.identity.toLowerCase()) fail("this confirmation is for another vault (identity differs)");
      if (s.vault && s.vault.toLowerCase() !== v.toLowerCase() && s.nonce > 0) fail("this vault already has an address and signed actions");
      s.vault = v; save();
      return overview();
    },

    // 6. sync: the companion's status, sealed to this vault's ML-KEM-768 key
    sync({ input }) {
      need(); const s = st();
      const p = parsePayload(input);
      let view, sealed = false;
      if (p.type === "sync-kem") {
        try { view = F.openSyncK(S.keys, p); sealed = true; } catch { fail("this status was sealed for another vault (ML-KEM can't open it)"); }
      } else if (p.type === "sync" || (p.nonce != null && p.vault)) view = p;
      else fail("this isn't a status QR from the companion");
      if (!s.vault) fail("enter the vault address first");
      if (String(view.vault).toLowerCase() !== s.vault.toLowerCase()) fail("this status is for another vault");
      if (view.chain_id != null && Number(view.chain_id) !== s.chainId) fail("this status is for another network");
      const ep = Number(view.epoch ?? s.epoch), nonce = Number(view.nonce);
      if (!Number.isInteger(nonce) || nonce < 0) fail("the status has no valid nonce");
      const last = S.data.lastSync;
      if (ep < s.epoch || (last && ep === last.epoch && nonce < last.nonce) || (last && view.time && last.time && Number(view.time) < last.time)) fail("this status is older than the last one: scan a fresh one");
      const before = { nonce: s.nonce, chainUsed: s.chainUsed, nextLeaf: s.nextLeaf, mode: C.MODE_NAME[s.mode], epoch: s.epoch };
      const notes = [];
      if (ep === s.epoch + 1) {
        if (!S.data.pendingRotation) fail("the chain shows a key rotation this app didn't sign");
        const r = C.rotation(mnemonic(), s, { chainLen: S.data.pendingRotation.chainLen }); r.apply(); S.trees.clear(); S.data.pendingRotation = null; notes.push("key rotation confirmed: generation " + s.epoch);
      } else if (ep > s.epoch + 1) fail("the status is more than one rotation ahead of this app");
      if (nonce < s.nonce) notes.push(`${s.nonce - nonce} signed action(s) were never relayed; their proofs are void`);
      s.nonce = nonce;
      if (view.chain_used != null) s.chainUsed = Number(view.chain_used);
      // A one-time key is never reused, even if a signed bundle was never relayed.
      if (view.next_leaf != null) s.nextLeaf = Math.max(s.nextLeaf, Number(view.next_leaf));
      if (view.mode != null) { const md = typeof view.mode === "number" ? view.mode : C.MODE[view.mode]; if (md !== s.mode) notes.push("mode is now " + C.MODE_NAME[md]); s.mode = md; if (S.data.pendingMode === C.MODE_NAME[md]) S.data.pendingMode = null; }
      if (view.guardian) s.guardian = addr(view.guardian, "guardian", { allowZero: true });
      if (view.evacuate_to) s.evacuateTo = addr(view.evacuate_to, "cold address", { allowZero: true });
      if (S.data.pendingGuardian && view.guardian && String(view.guardian).toLowerCase() === S.data.pendingGuardian.guardian.toLowerCase()) S.data.pendingGuardian = null;
      if (view.nist_ready != null) S.data.nistReady = !!view.nist_ready;
      if (Array.isArray(view.balances)) S.data.balances = view.balances.map((b) => ({ symbol: String(b.symbol || "?").slice(0, 12), address: b.address || b.token, decimals: Number(b.decimals ?? 18), amount: String(BigInt(b.amount ?? b.raw ?? 0)) }));
      if (Array.isArray(view.agents)) for (const a of view.agents) { const x = (S.data.agents || []).find((y) => y.agent.toLowerCase() === String(a.agent).toLowerCase()); if (x) Object.assign(x, { spentToday: a.spent_today, spentTotal: a.spent_total }); }
      S.data.lastSync = { t: now(), nonce, epoch: s.epoch, time: view.time ? Number(view.time) : null, block: view.block ?? null, sealed };
      save();
      return { sealed, before, after: { nonce: s.nonce, chainUsed: s.chainUsed, nextLeaf: s.nextLeaf, mode: C.MODE_NAME[s.mode], epoch: s.epoch }, notes, overview: overview() };
    },

    // 7-12. prepare an action -> plain-words review -> sign
    prepare(a) {
      need(); const s = st();
      if (!s.vault) fail("set the vault address first (Vault → Genesis)");
      const warnings = []; let kind, data, extra = {};
      const tokenOf = (o) => {
        const net = networkOf(s.chainId);
        if (o.tokenKind === "native") return { address: NATIVE, decimals: 18, symbol: net.native };
        if (o.tokenKind === "custom") {
          const d = Number(o.decimals); if (!Number.isInteger(d) || d < 0 || d > 36) fail("decimals: a whole number from 0 to 36");
          const t = { address: addr(o.token, "token"), decimals: d, symbol: String(o.symbol || "").trim().slice(0, 12) || C.short(o.token) };
          if (!(S.data.tokens || []).some((x) => x.address.toLowerCase() === t.address.toLowerCase())) (S.data.tokens = S.data.tokens || []).push(t);
          return t;
        }
        const st0 = net.assets.find((x) => x.address.toLowerCase() === String(o.token || net.assets[0].address).toLowerCase()) || net.assets[0];
        return { address: st0.address, decimals: st0.decimals, symbol: st0.symbol };
      };
      const amount = (v, d, field) => { let x; try { x = C.parseUnits(String(v ?? "").replace(/,/g, ""), d); } catch { fail(`${field}: not a valid amount (up to ${d} decimals)`); } if (x <= 0n) fail(`${field}: must be more than 0`); return x; };
      switch (a?.type) {
        case "send": {
          const t = tokenOf(a), to = addr(a.to, "recipient"), amt = amount(a.amount, t.decimals, "amount");
          if (to.toLowerCase() === s.vault.toLowerCase()) fail("the recipient is the vault itself");
          const bal = (S.data.balances || []).find((b) => String(b.address).toLowerCase() === t.address.toLowerCase());
          if (bal && BigInt(bal.amount) < amt) warnings.push(`more than the last known balance (${C.fmtUnits(bal.amount, bal.decimals)} ${bal.symbol}); the contract will refuse it if it's still short`);
          if (!bal) warnings.push("no balance known for this token: sync to see it");
          kind = C.KIND.Transfer; data = C.actionData.transfer({ token: t.address, to, amount: amt }); extra = { token: t }; break;
        }
        case "allowance": {
          const t = tokenOf(a), agent = addr(a.agent, "agent"), daily = amount(a.daily, t.decimals, "daily cap"), total = amount(a.total, t.decimals, "total cap");
          if (total < daily) fail("the total cap is smaller than the daily cap");
          const days = Number(a.days); if (!(days >= 1 && days <= 3650)) fail("expiry: 1 to 3650 days");
          const recipient = a.recipientMode === "fixed" ? addr(a.recipient, "fixed recipient") : ZERO;
          const expiry = Math.floor(now() / 1000) + Math.round(days * 86400);
          kind = C.KIND.SetAllowance; data = C.actionData.setAllowance({ agent, token: t.address, daily, total, expiry, recipient }); extra = { token: t, agent, daily: String(daily), total: String(total), expiry, recipient, name: String(a.name || "").slice(0, 40) }; break;
        }
        case "revoke": kind = C.KIND.Revoke; { const agent = addr(a.agent, "agent"); data = C.actionData.revoke({ agent }); extra = { agent }; } break;
        case "guardian": {
          const guardian = addr(a.guardian, "guardian"), evacuateTo = addr(a.evacuateTo, "cold address");
          if (guardian.toLowerCase() === evacuateTo.toLowerCase()) warnings.push("the Guardian and the cold address are the same key: keep the cold address offline");
          if (evacuateTo.toLowerCase() === s.vault.toLowerCase()) fail("the cold address can't be the vault itself");
          kind = C.KIND.SetGuardian; data = C.actionData.setGuardian({ guardian, evacuateTo }); extra = { guardian, evacuateTo }; break;
        }
        case "mode": {
          const md = C.MODE[a.mode]; if (md == null) fail("mode: fast, strict or nist");
          if (md === s.mode) fail(`the vault is already in ${a.mode} mode`);
          if (md === 2 && !S.data.nistReady && !a.nistSetupDone) fail("NIST mode needs the companion's NIST setup first (olympus nist <vault>): run it, then scan a fresh status, or tick “the setup is done”");
          if (md === 2) warnings.push("in NIST mode the contract verifies ML-DSA-65 itself: about 5.4 million gas per action");
          kind = C.KIND.SetMode; data = C.actionData.setMode({ mode: md }); extra = { mode: a.mode }; break;
        }
        case "relayer": { const relayer = addr(a.relayer, "relayer"); kind = C.KIND.SetRelayer; data = C.actionData.setRelayer({ relayer, allowed: !!a.allowed }); extra = { relayer, allowed: !!a.allowed }; break; }
        case "rotate": {
          const len = Number(a.chainLen ?? s.chainLen); if (!(len >= 8 && len <= 8192)) fail("chain length: 8 to 8192");
          if (S.data.pendingRotation) fail("a rotation is already signed and waiting: relay it and sync first");
          progress("rotate", 0.1, "Building the next generation's hash chain and one-time key tree");
          const r = C.rotation(mnemonic(), s, { chainLen: len });
          kind = C.KIND.Rotate; data = r.data; extra = { chainLen: len };
          warnings.push("the rotation is signed with SLH-DSA-128s too: about a minute on this computer");
          break;
        }
        default: fail("unknown action");
      }
      // Which proof this action will use, and whether one is left.
      if (s.mode === 0 && s.chainUsed + 1 >= s.chainLen && kind !== C.KIND.Rotate && kind !== C.KIND.SetMode) fail("only one hash-chain link is left: rotate keys first (Keys)");
      if (s.mode === 0 && s.chainUsed + 1 >= s.chainLen && kind === C.KIND.SetMode && BigInt(C.hex(C.bytes(data))) === 0n) fail("only one hash-chain link is left: rotate keys or switch to STRICT/NIST (Keys)");
      if (s.mode === 0 && s.chainUsed >= s.chainLen) fail("the hash chain is used up");
      if (s.mode === 1 && s.nextLeaf >= 1 << s.wotsHeight) fail("no one-time keys left: rotate keys first (Keys)");
      const dataHex = C.hex(C.bytes(data)), review = C.describe(kind, dataHex, meta());
      const id = C.hex(random(8));
      S.drafts.clear(); S.drafts.set(id, { kind, data: dataHex, type: a.type, extra, nonce: s.nonce, mode: s.mode });
      const proof = ["hash chain link " + (s.chainUsed + 1) + " of " + s.chainLen, "one-time key " + (s.nextLeaf + 1) + " of " + (1 << s.wotsHeight), "ML-DSA-65 verified on chain"][s.mode];
      return { draftId: id, kind, kindName: C.KIND_NAME[kind], review, warnings, data: dataHex, nonce: s.nonce, mode: C.MODE_NAME[s.mode], proof, network: networkOf(s.chainId).name, vault: s.vault };
    },
    sign({ draftId }) {
      need(); const s = st();
      const d = S.drafts.get(draftId); if (!d) fail("this review expired: prepare the action again");
      if (d.nonce !== s.nonce || d.mode !== s.mode) fail("the vault changed since the review: prepare the action again");
      S.drafts.delete(draftId);
      progress("sign", 0.1, d.kind === C.KIND.Rotate ? "Signing with ML-DSA-65 and SLH-DSA-128s (about a minute)" : s.mode === 1 ? "Signing with ML-DSA-65 and a one-time key" : "Signing with ML-DSA-65");
      const b = F.signActionK(S.master, S.keys, s, { kind: d.kind, data: d.data }, treeOf);
      const review = C.describe(d.kind, d.data, meta());
      b.description = review.title + ": " + review.lines.map(([k, v]) => `${k} ${v}`).join(", ");
      s.history[0].title = review.title; s.history[0].lines = review.lines;
      // Local records the screens use (the chain stays the truth; sync updates them).
      if (d.type === "allowance") { S.data.agents = (S.data.agents || []).filter((x) => x.agent.toLowerCase() !== d.extra.agent.toLowerCase()); S.data.agents.unshift({ ...d.extra, status: "signed", nonce: b.nonce }); }
      if (d.type === "revoke") { const x = (S.data.agents || []).find((y) => y.agent.toLowerCase() === d.extra.agent.toLowerCase()); if (x) { x.status = "revoked"; x.revokedNonce = b.nonce; } else (S.data.agents = S.data.agents || []).unshift({ agent: d.extra.agent, status: "revoked", revokedNonce: b.nonce }); }
      if (d.type === "relayer") { S.data.relayers = (S.data.relayers || []).filter((x) => x.relayer.toLowerCase() !== d.extra.relayer.toLowerCase()); S.data.relayers.unshift({ relayer: d.extra.relayer, allowed: d.extra.allowed, nonce: b.nonce }); }
      if (d.type === "guardian") { S.data.pendingGuardian = { ...d.extra, nonce: b.nonce }; }
      if (d.type === "mode") S.data.pendingMode = d.extra.mode;
      if (d.type === "rotate") S.data.pendingRotation = { epoch: s.epoch + 1, chainLen: d.extra.chainLen, nonce: b.nonce };
      S.data.bundles = S.data.bundles || {}; S.data.bundles[b.nonce + ":" + s.epoch] = b;
      const keys = Object.keys(S.data.bundles); if (keys.length > KEEP_BUNDLES) for (const k of keys.slice(0, keys.length - KEEP_BUNDLES)) delete S.data.bundles[k];
      s.history[0].bundle = b.nonce + ":" + s.epoch;
      save();
      progress("sign", 1, "Signed");
      return { bundle: b, frames: C.toFrames(b), bytes: JSON.stringify(b).length, review, overview: overview() };
    },
    /// After relaying a mode switch, rotation or Guardian change, without a status QR at hand.
    confirmPending({ what }) {
      need(); const s = st();
      if (what === "mode" && S.data.pendingMode) { s.mode = C.MODE[S.data.pendingMode]; S.data.pendingMode = null; }
      else if (what === "rotation" && S.data.pendingRotation) { C.rotation(mnemonic(), s, { chainLen: S.data.pendingRotation.chainLen }).apply(); S.trees.clear(); S.data.pendingRotation = null; }
      else if (what === "guardian" && S.data.pendingGuardian) { s.guardian = S.data.pendingGuardian.guardian; s.evacuateTo = S.data.pendingGuardian.evacuateTo; S.data.pendingGuardian = null; }
      else fail("nothing of that kind is waiting");
      save(); return overview();
    },

    // 13. history and encrypted export
    history() {
      need();
      return st().history.map((h) => ({ t: h.t, nonce: h.nonce, kind: h.kind, kindName: C.KIND_NAME[h.kind], mode: h.mode, ah: h.ah, title: h.title || C.KIND_NAME[h.kind], lines: h.lines || [], hasBundle: !!(h.bundle && S.data.bundles?.[h.bundle]), ref: h.bundle || null }));
    },
    bundle({ ref }) {
      need(); const b = S.data.bundles?.[ref]; if (!b) fail("this bundle is no longer kept");
      return { bundle: b, frames: C.toFrames(b), bytes: JSON.stringify(b).length, review: C.describe(b.kind, b.data, meta()) };
    },
    exportState({ password }) {
      need(); pwCheck(password, "export password");
      const s = st();
      const pub = { app: "olympus-vault", type: "state-export", exported: new Date(now()).toISOString(), state: { ...s, history: s.history.map(({ bundle, ...h }) => h) }, genesis: S.data.genesis || null,
        balances: S.data.balances || [], agents: S.data.agents || [], relayers: S.data.relayers || [], lastSync: S.data.lastSync || null };
      return { file: { kind: "olympus-state-export", ...seal(password, pub) }, name: `olympus-state-${s.chainId}-${(s.vault || "undeployed").slice(2, 8)}.json` };
    },
    openExport({ text, password }) {
      let f; try { f = JSON.parse(text); } catch { fail("not an export file"); }
      try { return C.openLocal(password, f); } catch { fail("wrong password, or not an Olympus export"); }
    },

    // 14. verify a genesis or a bundle, all locally
    verify({ input, genesisInput }) {
      const p = parsePayload(input), checks = [], ok = (name, pass, detail = "") => checks.push({ name, ok: !!pass, detail });
      const mine = S ? st() : null;
      if (p.type === "genesis") {
        try { C.verifyGenesis(p); ok("Genesis statement matches every field", true); ok("ML-DSA-65 signature (FIPS 204)", true); ok("SLH-DSA-SHAKE-128s signature (FIPS 205)", true); ok("Identity = keccak256(ML-DSA-65 public key)", true); }
        catch (e) { ok("Genesis checks", false, e.message); }
        const net = networkOf(p.chain_id);
        ok("Network is supported", !!net, net ? `${net.name} (${p.chain_id})` : String(p.chain_id));
        if (mine) ok("This is the unlocked vault", p.identity?.toLowerCase() === mine.identity.toLowerCase(), p.identity?.toLowerCase() === mine.identity.toLowerCase() ? "same identity" : "another vault's genesis");
        return { type: "genesis", ok: checks.every((c) => c.ok || c.name === "This is the unlocked vault"), checks, summary: { network: net?.name, identity: p.identity, fingerprint: p.identity && fingerprint(p.identity), mode: C.MODE_NAME[p.mode], chainLen: p.chain_len, wotsHeight: p.wots_height, guardian: p.guardian, evacuateTo: p.evacuate_to } };
      }
      if (p.type !== "action") fail("this file is neither a genesis nor a signed bundle");
      const b = p, ah = C.actionHash({ chainId: b.chain, vault: b.vault, nonce: b.nonce, kind: b.kind, data: b.data });
      ok("Action hash = keccak256(TAG, chain, vault, nonce, kind, keccak256(data))", ah === String(b.action_hash).toLowerCase());
      // The vault's public keys: from a genesis given alongside, else from the unlocked vault if it's the same one.
      let g = genesisInput ? parsePayload(genesisInput) : null;
      if (g && g.type !== "genesis") fail("the second file isn't a genesis");
      if (g) { try { C.verifyGenesis(g); } catch (e) { fail("the genesis given alongside doesn't verify: " + e.message); } }
      const ownVault = mine && mine.vault && String(b.vault).toLowerCase() === mine.vault.toLowerCase();
      const pk = g?.ml_dsa_public || (ownVault ? C.hex(S.keys.dsa.publicKey) : null), slhPk = g?.slh_dsa_public || (ownVault ? C.hex(S.keys.slh.publicKey) : null);
      if (pk) ok("ML-DSA-65 identity signature over the action hash", C.dsaVerify(b.identity_sig, ah, pk));
      else ok("ML-DSA-65 identity signature", false, "add the vault's genesis file to check it (or unlock that vault)");
      const head = ownVault ? mine.chainHead : g?.chain_head, root = ownVault ? mine.wotsRoot : g?.wots_root, len = ownVault ? mine.chainLen : g?.chain_len;
      if (b.mode === "fast") {
        ok("Commitment = keccak256(action hash, preimage)", C.commitment(ah, b.preimage) === String(b.commitment).toLowerCase());
        if (head) { let v = C.bytes(b.preimage), hit = 0; for (let i = 1; i <= len; i++) { v = C.keccak(v); if (C.hex(v) === String(head).toLowerCase()) { hit = i; break; } } ok("Preimage hashes to the hash-chain head", hit > 0, hit ? `link ${len - hit + 1} of ${len}` : "not on this generation's chain (rotated since?)"); }
      } else if (b.mode === "strict") {
        if (root) ok(`Winternitz one-time signature (leaf ${b.leaf}) under the key root`, C.wotsVerify(ah, b.leaf, b.wots_sig, b.path, root));
        else ok("Winternitz one-time signature", false, "no key root known: add the genesis");
      } else if (b.mode === "nist") ok("NIST mode: the ML-DSA-65 signature is what the contract checks", b.dsa_sig === b.identity_sig);
      if (Number(b.kind) === C.KIND.Rotate) { if (slhPk) ok("SLH-DSA-128s signature on the rotation", C.slhVerify(b.slh_sig, ah, slhPk)); else ok("SLH-DSA-128s signature", false, "add the genesis to check it"); }
      const net = networkOf(b.chain);
      return { type: "action", ok: checks.every((c) => c.ok), checks, review: C.describe(b.kind, b.data, tokenMeta(b.chain, S ? S.data.tokens : [])), summary: { network: net?.name || b.chain, vault: b.vault, nonce: b.nonce, mode: b.mode } };
    },

    // frames helper for the camera: the renderer feeds decoded QR texts one by one
    decodeFrames({ lines }) {
      const col = C.frameCollector(); let r = { done: false, have: 0, total: 0 };
      for (const l of lines || []) r = col.add(l);
      return r.done ? { done: true, text: JSON.stringify(r.value) } : { done: false, have: r.have, total: r.total };
    },

    // a fresh start (Settings → erase): removes the vault file after the password is given again
    erase({ password, confirm }) {
      need(); if (password !== S.password) fail("the password is wrong");
      if (confirm !== "ERASE") fail("type ERASE to confirm");
      api.lock(); rmSync(FILE, { force: true }); rmSync(LOCK, { force: true });
      return { erased: true };
    },
  };
  return api;
}
