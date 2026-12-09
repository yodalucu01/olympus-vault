// Olympus Vault /try: the vault side and a stand-in for the contract, in a Web Worker. Everything stays in this tab.
// core.js is app/core/index.mjs (the file the desktop app runs) bundled with its @noble deps.
// The contract stand-in mirrors OlympusVault.sol's checks (nonce, action hash, hash chain, Winternitz + Merkle,
// ML-DSA-65, agent caps) in JavaScript: it shows the rules, it is not the deployed contract.
/* global OlympusCore */
importScripts("/try/core.js?v=4243e0099e");
const C = OlympusCore;

const CHAIN_ID = 4663;                                              // Robinhood Chain
const VAULT = "0x0000000000000000000000000000000000071a5e";          // example vault address for the demo
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";           // USDG on Robinhood Chain (6 decimals)
const LEN = 256, HEIGHT = 4;                                        // demo sizes: 256 links, 16 one-time keys

let V = null;   // the offline vault: words, master, keys, chain, tree, counters
let K = null;   // the contract stand-in: what the chain would store

const post = (id, ok, value, error) => postMessage({ id, ok, value, error });
const sizes = (k) => ({ dsa_pk: k.dsa.publicKey.length, kem_pk: k.kem.publicKey.length });
const fp = (h) => h.slice(2, 18).toUpperCase().match(/.{4}/g).join("-");
const bits = (s) => s.split(" ").length * 11 - 8;

function keysFrom(words) {
  const master = C.masterFromMnemonic(words);
  const dsa = C.ml_dsa65.keygen(C.shake("ml-dsa-65", [master], 32));
  const kem = C.ml_kem768.keygen(C.shake("ml-kem-768", [master], 64));
  return { master, dsa, kem, identity: C.hex(C.keccak(dsa.publicKey)) };
}

// one action as the contract encodes it (kind + data), shared by sign() and the live comparison
function build({ kind, addr, amount, total }) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) throw new Error("the address must be 0x and 40 hex characters");
  const units = C.parseUnits(amount, 6);
  let k, data;
  if (kind === "transfer") { k = C.KIND.Transfer; data = C.actionData.transfer({ token: USDG, to: addr, amount: units }); }
  else if (kind === "allowance") {
    k = C.KIND.SetAllowance;
    const tot = total != null && total !== "" ? C.parseUnits(total, 6) : units * 4n;
    data = C.actionData.setAllowance({ agent: addr, token: USDG, daily: units, total: tot, expiry: Math.floor(Date.now() / 1000) + 30 * 86400, recipient: null });
  }
  else if (kind === "revoke") { k = C.KIND.Revoke; data = C.actionData.revoke({ agent: addr }); }
  else if (kind === "guardian") { k = C.KIND.SetGuardian; data = C.actionData.setGuardian({ guardian: addr, evacuateTo: "0x00000000000000000000000000000000000c01d0" }); }
  else throw new Error("unknown action");
  return { k, data };
}

const api = {
  // step I: seed, keys, hash chain, one-time keys
  make(_, progress) {
    const words = C.newMnemonic();
    progress("keys");
    const k = keysFrom(words);
    progress("chain");
    const chain = C.chainOf(k.master, 0, LEN);
    progress("tree");
    const tree = C.wotsTree(k.master, 0, HEIGHT);
    V = { words, ...k, chain, tree, nonce: 0, chainUsed: 0, nextLeaf: 0 };
    K = { nonce: 0, head: chain.head, root: tree.root, used: new Set(), identity: k.identity, pk: k.dsa.publicKey, guardian: null, cold: null, allowance: null, agentEpoch: 0, day: 0, mode: 0 };
    return { words: words.split(" "), entropy: bits(words), identity: k.identity, fingerprint: fp(k.identity), ...sizes(k), chain_head: chain.head, chain_len: LEN, wots_root: tree.root, wots_keys: 1 << HEIGHT, vault: VAULT, chain_id: CHAIN_ID };
  },

  // the slow key, in a second worker: SLH-DSA-SHAKE-128s, through the core's own deriveKeys (all three keys again)
  slh({ words, identity }) {
    const k = C.deriveKeys(C.masterFromMnemonic(words.join(" ")));
    return { slh_pk: k.slh.publicKey.length, slh_sk: k.slh.secretKey.length, same_identity: k.identity === identity };
  },

  // step II: sign one action offline (mirrors core.signAction, with keys kept in memory)
  sign({ mode, kind, addr, amount, total }) {
    if (!V) throw new Error("make a vault first");
    const { k, data } = build({ kind, addr, amount, total });
    const t0 = performance.now();
    const dataHex = C.hex(data);
    const ah = C.actionHash({ chainId: CHAIN_ID, vault: VAULT, nonce: V.nonce, kind: k, data: dataHex });
    const b = { type: "action", v: 1, vault: VAULT, chain: CHAIN_ID, nonce: V.nonce, kind: k, data: dataHex, action_hash: ah, mode: C.MODE_NAME[mode], identity_sig: C.hex(C.dsaSign(V.dsa.secretKey, ah)) };
    const checks = [["ML-DSA-65 signature checks against the vault's key", C.dsaVerify(b.identity_sig, ah, V.dsa.publicKey)]];
    if (mode === 0) {
      if (V.chainUsed + 1 >= LEN) throw new Error("the demo hash chain is used up: make a new vault");
      b.preimage = V.chain.link(V.chainUsed); b.commitment = C.commitment(ah, b.preimage);
      checks.push(["keccak(link) is the previous link, all the way up to the head", C.keccakHex(b.preimage) === (V.chainUsed ? V.chain.link(V.chainUsed - 1) : V.chain.head)]);
      V.chainUsed += 1;
    } else if (mode === 1) {
      if (V.nextLeaf >= 1 << HEIGHT) throw new Error("all 16 demo one-time keys are used: make a new vault");
      b.leaf = V.nextLeaf; b.wots_sig = C.wotsSign(V.master, 0, b.leaf, ah); b.path = V.tree.path(b.leaf);
      checks.push(["Winternitz signature + Merkle path lead to the root", C.wotsVerify(ah, b.leaf, b.wots_sig, b.path, V.tree.root)]);
      V.nextLeaf += 1;
    } else {
      b.dsa_sig = b.identity_sig;
    }
    V.nonce += 1;
    const frames = C.toFrames(b);
    const d = C.describe(k, dataHex, { symbols: { [USDG.toLowerCase()]: "USDG" }, decimals: { [USDG.toLowerCase()]: 6 } });
    const bytes = new TextEncoder().encode(JSON.stringify(b)).length;
    return { bundle: b, frames, describe: d, checks, ms: Math.round(performance.now() - t0), bytes,
      proof: mode === 0 ? { link: b.preimage, commitment: b.commitment, index: V.chainUsed } : mode === 1 ? { leaf: b.leaf, path: b.path.length, sig: b.wots_sig.length } : null,
      sig_bytes: (b.identity_sig.length - 2) / 2 };
  },

  // live demo vault (try/live.js): the same action hashed for a real vault address and its on-chain nonce
  liveAction({ chainId, vault, nonce, kind, addr, amount }) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(vault)) throw new Error("no demo vault address");
    const { k, data } = build({ kind, addr, amount });
    const dataHex = C.hex(data);
    return { kind: k, data: dataHex, action_hash: C.actionHash({ chainId: Number(chainId), vault, nonce: Number(nonce), kind: k, data: dataHex }) };
  },
  // the key data OlympusMLDSA65 reads for this vault's ML-DSA-65 key (A = matrix, B = tr and t1), from the public key only
  keyData() {
    if (!V) throw new Error("make a vault first");
    const { A, B } = C.precompute(V.dsa.publicKey);
    return { pk: C.hex(V.dsa.publicKey), a: C.hex(A), b: C.hex(B) };
  },

  // step III: what the companion and the contract do with the frames
  submit({ frames, tamper }) {
    if (!K) throw new Error("make a vault first");
    const col = C.frameCollector(); let r;
    for (const f of [...frames].sort(() => Math.random() - .5)) r = col.add(f);
    if (!r.done) throw new Error("frames missing");
    const b = r.value;
    const rows = [["All " + frames.length + " frames read in random order, CRC matches", true]];
    if (tamper) { // an attacker changes the action after it was signed and recomputes its hash
      const d = C.bytes(b.data); d[d.length - 1] ^= 1; b.data = C.hex(d);
      b.action_hash = C.actionHash({ chainId: b.chain, vault: b.vault, nonce: b.nonce, kind: b.kind, data: b.data });
      rows.push(["One bit of the action changed after signing", true]);
    }
    const ah = C.actionHash({ chainId: CHAIN_ID, vault: VAULT, nonce: K.nonce, kind: b.kind, data: b.data });
    const okNonce = b.nonce === K.nonce;
    rows.push([`Nonce is the vault's next one (${K.nonce})`, okNonce]);
    rows.push(["Action hash = keccak(tag, chain, vault, nonce, kind, data)", ah === b.action_hash]);
    let okProof;
    if (b.mode === "fast") {
      const step = C.keccakHex(b.preimage) === K.head;
      rows.push(["Commit, then reveal: keccak(link) = stored head", step]);
      rows.push(["Commitment binds this action to the link", C.commitment(ah, b.preimage) === b.commitment]);
      okProof = step && C.commitment(ah, b.preimage) === b.commitment;
    } else if (b.mode === "strict") {
      const fresh = !K.used.has(b.leaf);
      rows.push([`One-time key #${b.leaf} not used before`, fresh]);
      const w = C.wotsVerify(ah, b.leaf, b.wots_sig, b.path, K.root);
      rows.push(["Winternitz signature verifies under the stored root", w]);
      okProof = fresh && w;
    } else {
      okProof = C.dsaVerify(b.dsa_sig, ah, K.pk);
      rows.push(["ML-DSA-65 (FIPS 204, context olympus/v1) verifies against the identity key", okProof]);
    }
    const ok = okNonce && ah === b.action_hash && okProof;
    let effect = null;
    if (ok) {
      K.nonce += 1;
      if (b.mode === "fast") K.head = b.preimage;
      if (b.mode === "strict") K.used.add(b.leaf);
      const d = C.bytes(b.data), w = (i) => d.slice(32 * i, 32 * i + 32), a = (i) => C.checksum(C.hex(w(i).slice(12))), u = (i) => BigInt(C.hex(w(i)));
      if (b.kind === C.KIND.SetAllowance) { K.allowance = { agent: a(0), daily: u(2), total: u(3), expiry: Number(u(4)), spentToday: 0n, spentTotal: 0n, day: K.day, epoch: K.agentEpoch }; effect = "allowance"; }
      if (b.kind === C.KIND.Revoke && K.allowance && K.allowance.agent.toLowerCase() === a(0).toLowerCase()) { K.allowance = null; effect = "revoked"; }
      if (b.kind === C.KIND.SetGuardian) { K.guardian = a(0); K.cold = a(1); effect = "guardian"; }
      if (b.kind === C.KIND.Transfer) effect = "transfer";
    }
    return { ok, rows, effect, nonce: K.nonce, error: ok ? null : !okNonce ? "Refused: that nonce is already spent (a replay)" : "Refused: BadProof()" };
  },

  // step IV: the agent pays from its allowance (mirrors OlympusVault.agentPay and remaining)
  pay({ amount }) {
    const a = K && K.allowance, units = C.parseUnits(amount, 6);
    if (!a || a.epoch !== K.agentEpoch) return { ok: false, error: "NotAgent()", sel: "0x0d9ab13f" };
    if (a.day !== K.day) { a.day = K.day; a.spentToday = 0n; }
    if (a.spentToday + units > a.daily || a.spentTotal + units > a.total) return { ok: false, error: "OverLimit()", sel: "0xb92612ed", ...left() };
    a.spentToday += units; a.spentTotal += units;
    return { ok: true, invoice: "inv_" + Math.random().toString(36).slice(2, 10), ...left() };
  },
  nextDay() { if (K) K.day += 1; return left(); },
  left() { return left(); },

  // step V: Shamir 2-of-3 on the seed
  split() {
    if (!V) throw new Error("make a vault first");
    return C.shamirSplit(V.words, crypto.getRandomValues(new Uint8Array(32))).map((s) => ({ x: s.x, words: s.words }));
  },
  join({ a, b }) {
    const words = C.shamirJoin(a, b), k = keysFrom(words);
    return { same: words === V.words, identity: k.identity, fingerprint: fp(k.identity) };
  },
  alone({ s }) { const k = keysFrom(s.words); return { fingerprint: fp(k.identity), same: k.identity === V.identity }; },
};

function left() {
  const a = K && K.allowance;
  if (!a) return { today: "0", total: "0", daily: "0", cap: "0", day: K ? K.day : 0 };
  const spent = a.day === K.day ? a.spentToday : 0n, total = a.total - a.spentTotal; let today = a.daily - spent; if (today > total) today = total;
  return { today: C.fmtUnits(today, 6), total: C.fmtUnits(total, 6), daily: C.fmtUnits(a.daily, 6), cap: C.fmtUnits(a.total, 6), spentToday: C.fmtUnits(spent, 6), spentTotal: C.fmtUnits(a.spentTotal, 6), day: K.day, agent: a.agent };
}

onmessage = (e) => {
  const { id, fn, args } = e.data;
  try {
    if (!api[fn]) throw new Error("no such call: " + fn);
    post(id, true, api[fn](args || {}, (stage) => postMessage({ id, stage })));
  } catch (err) { post(id, false, null, String(err && err.message || err)); }
};
postMessage({ id: 0, ok: true, value: "ready" });
