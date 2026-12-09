// Olympus Vault core. One file, no network, no Node-only APIs (runs in the offline app's renderer, in Node and in tests).
//
//   seed (24 words) ──► master secret ──► ML-DSA-65  (FIPS 204)  identity: signs every action and the genesis
//                                     ├─► SLH-DSA-SHAKE-128s (205) signs the genesis and every key rotation
//                                     ├─► ML-KEM-768 (FIPS 203)    the companion seals the vault's status to it
//                                     ├─► hash chain (per epoch)   FAST mode proofs (commit / reveal)
//                                     └─► Winternitz keys (per epoch, Merkle tree)  STRICT mode proofs
// NIST mode: the contract verifies the ML-DSA-65 signature itself, against key data from precompute().
import { keccak_256, shake128, shake256 } from "@noble/hashes/sha3.js";
import { scrypt } from "@noble/hashes/scrypt.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_shake_128s } from "@noble/post-quantum/slh-dsa.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { generateMnemonic, mnemonicToEntropy, validateMnemonic, entropyToMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

export const CTX_TEXT = "olympus/v1";
export const CTX = new TextEncoder().encode(CTX_TEXT);
export const NATIVE = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
export const KIND = { Transfer: 1, SetAllowance: 2, Revoke: 3, SetGuardian: 4, SetMode: 5, SetRelayer: 6, Rotate: 7 };
export const KIND_NAME = Object.fromEntries(Object.entries(KIND).map(([k, v]) => [v, k]));
export const MODE = { fast: 0, strict: 1, nist: 2 };
export const MODE_NAME = ["fast", "strict", "nist"];

// ------------------------------------------------------------------ bytes
const enc = new TextEncoder();
export const hex = (b) => "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export function bytes(h) {
  if (h instanceof Uint8Array) return h;
  const s = String(h).replace(/^0x/i, "");
  if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error("not hex: " + String(h).slice(0, 20));
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}
export const concat = (...parts) => { const n = parts.reduce((a, p) => a + p.length, 0), o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; };
export const be = (n, len) => { const b = new Uint8Array(len); let v = BigInt(n); for (let i = len - 1; i >= 0; i--) { b[i] = Number(v & 0xffn); v >>= 8n; } return b; };
export const keccak = (...parts) => keccak_256(concat(...parts.map(bytes)));
export const keccakHex = (...parts) => hex(keccak(...parts));
const eqBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/// Domain-separated SHAKE-256: "olympus/" || label || 0x00 || for each part: u32 length || part.
export function shake(label, parts = [], n = 32) {
  const chunks = [enc.encode("olympus/" + label), new Uint8Array([0])];
  for (const p of parts) { const b = typeof p === "string" ? enc.encode(p) : bytes(p); chunks.push(be(b.length, 4), b); }
  return shake256(concat(...chunks), { dkLen: n });
}

// ------------------------------------------------------------------ ABI (only the static types the vault uses)
const word = (v) => be(BigInt(v), 32);
const addrWord = (a) => { const b = bytes(a); if (b.length !== 20) throw new Error("bad address " + a); return concat(new Uint8Array(12), b); };
export const abi = {
  address: addrWord, uint: word, bytes32: (h) => { const b = bytes(h); if (b.length !== 32) throw new Error("bad bytes32"); return b; },
  encode: (...words) => concat(...words),
};
export const checksum = (a) => {
  const s = String(a).toLowerCase().replace(/^0x/, ""), h = keccak_256(enc.encode(s));
  return "0x" + [...s].map((c, i) => (/[a-f]/.test(c) && ((h[i >> 1] >> (i % 2 ? 0 : 4)) & 15) >= 8 ? c.toUpperCase() : c)).join("");
};

/// Action data for each kind, exactly as OlympusVault.run() decodes it.
export const actionData = {
  transfer: ({ token, to, amount }) => abi.encode(addrWord(token), addrWord(to), word(amount)),
  setAllowance: ({ agent, token, daily, total, expiry, recipient }) => abi.encode(addrWord(agent), addrWord(token), word(daily), word(total), word(expiry), addrWord(recipient || "0x" + "00".repeat(20))),
  revoke: ({ agent }) => abi.encode(addrWord(agent)),
  setGuardian: ({ guardian, evacuateTo }) => abi.encode(addrWord(guardian), addrWord(evacuateTo)),
  setMode: ({ mode }) => abi.encode(word(mode)),
  setRelayer: ({ relayer, allowed }) => abi.encode(addrWord(relayer), word(allowed ? 1 : 0)),
  rotate: ({ head, len, root }) => abi.encode(bytes(head), word(len), bytes(root)),
};
const KIND_KEY = { 1: "transfer", 2: "setAllowance", 3: "revoke", 4: "setGuardian", 5: "setMode", 6: "setRelayer", 7: "rotate" };

/// Plain-words decoding of an action, for the offline screen ("decoded before you sign").
export function describe(kind, dataHex, { symbols = {}, decimals = {} } = {}) {
  const d = bytes(dataHex), w = (i) => d.slice(32 * i, 32 * i + 32), a = (i) => checksum(hex(w(i).slice(12))), u = (i) => BigInt(hex(w(i)));
  const amt = (token, v) => { const dec = decimals[token?.toLowerCase()] ?? (token?.toLowerCase() === NATIVE.toLowerCase() ? 18 : 6); const s = symbols[token?.toLowerCase()] || (token?.toLowerCase() === NATIVE.toLowerCase() ? "ETH" : short(token)); return fmtUnits(v, dec) + " " + s; };
  switch (Number(kind)) {
    case 1: return { title: "Send", lines: [["Amount", amt(a(0), u(2))], ["To", a(1)]] };
    case 2: { const exp = Number(u(4)); return { title: "Allow an agent to spend", lines: [["Agent", a(0)], ["Token", short(a(1))], ["Per day", amt(a(1), u(2))], ["In total", amt(a(1), u(3))], ["Until", new Date(exp * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC"], ["Recipient", /^0x0{40}$/i.test(a(5)) ? "anyone" : a(5)]] }; }
    case 3: return { title: "Revoke an agent", lines: [["Agent", a(0)]] };
    case 4: return { title: "Set the Guardian", lines: [["Guardian", a(0)], ["Funds go to", a(1)]] };
    case 5: return { title: "Switch verification mode", lines: [["Mode", MODE_NAME[Number(u(0))] || "?"]] };
    case 6: return { title: u(1) ? "Approve a relayer" : "Remove a relayer", lines: [["Relayer", a(0)]] };
    case 7: return { title: "Rotate one-time keys", lines: [["New chain length", String(u(1))], ["New key root", short(hex(w(2)))]] };
    default: return { title: "Unknown action", lines: [] };
  }
}
export const short = (h) => (h ? String(h).slice(0, 6) + "…" + String(h).slice(-4) : "—");
export function fmtUnits(v, dec) { const s = BigInt(v).toString().padStart(dec + 1, "0"); const i = s.slice(0, s.length - dec), f = s.slice(s.length - dec).replace(/0+$/, ""); return f ? `${i}.${f}` : i; }
export function parseUnits(str, dec) { const [i, f = ""] = String(str).trim().split("."); if (!/^\d+$/.test(i || "0") || !/^\d*$/.test(f) || f.length > dec) throw new Error("bad amount"); return BigInt(i || "0") * 10n ** BigInt(dec) + BigInt((f + "0".repeat(dec)).slice(0, dec) || "0"); }

export const TAG = keccak(enc.encode("OlympusAction(v1)"));
/// keccak256(abi.encode(TAG, chainid, vault, nonce, kind, keccak256(data))): one proof, one action, one vault, one chain.
export const actionHash = ({ chainId, vault, nonce, kind, data }) => hex(keccak(abi.encode(TAG, word(chainId), addrWord(vault), word(nonce), word(kind), keccak(data))));

// ------------------------------------------------------------------ seed and keys
export const newMnemonic = () => generateMnemonic(wordlist, 256);
export const checkMnemonic = (m) => validateMnemonic(normal(m), wordlist);
const normal = (m) => String(m).trim().toLowerCase().split(/\s+/).join(" ");
export function masterFromMnemonic(m) {
  if (!checkMnemonic(m)) throw new Error("these 24 words are not a valid seed");
  return shake("master", [mnemonicToEntropy(normal(m), wordlist)], 64);
}
export const mnemonicFromEntropy = (e) => entropyToMnemonic(bytes(e), wordlist);
export const entropyOf = (m) => mnemonicToEntropy(normal(m), wordlist);

/// The three post-quantum keys, derived deterministically from the seed (same words → same keys on any computer).
export function deriveKeys(master) {
  const dsa = ml_dsa65.keygen(shake("ml-dsa-65", [master], 32));
  const slh = slh_dsa_shake_128s.keygen(shake("slh-dsa-128s", [master], 48));
  const kem = ml_kem768.keygen(shake("ml-kem-768", [master], 64));
  return { dsa, slh, kem, identity: hex(keccak_256(dsa.publicKey)) };
}
export const dsaSign = (sk, msg) => ml_dsa65.sign(bytes(msg), sk, { context: CTX });
export const dsaVerify = (sig, msg, pk) => { try { return ml_dsa65.verify(bytes(sig), bytes(msg), bytes(pk), { context: CTX }); } catch { return false; } };
export const slhSign = (sk, msg) => slh_dsa_shake_128s.sign(bytes(msg), sk, { context: CTX });
export const slhVerify = (sig, msg, pk) => { try { return slh_dsa_shake_128s.verify(bytes(sig), bytes(msg), bytes(pk), { context: CTX }); } catch { return false; } };

// ------------------------------------------------------------------ FAST: hash chain
/// Link u (0-based) of epoch e is keccak^(len-1-u)(x0); the head stored on chain is keccak^len(x0).
export function chainOf(master, epoch, len) {
  let v = shake("chain", [master, be(epoch, 4)], 32);
  const links = new Array(len + 1); links[0] = v;           // links[k] = keccak^k(x0)
  for (let k = 1; k <= len; k++) { v = keccak_256(v); links[k] = v; }
  return { head: hex(links[len]), len, link: (used) => { if (used >= len) throw new Error("the hash chain is used up: rotate first"); return hex(links[len - 1 - used]); } };
}
export const commitment = (ah, preimage) => hex(keccak(abi.encode(bytes(ah), bytes(preimage))));

// ------------------------------------------------------------------ STRICT: Winternitz (w=16, 67 chains) under a Merkle root
const W_MAX = 15;
function walk(v, leaf, chain, from, to) { // v <- keccak256(v ‖ uint32 leaf ‖ uint8 chain ‖ uint8 step), step = from .. to-1
  const buf = new Uint8Array(38); buf.set(be(leaf, 4), 32); buf[36] = chain;
  let r = v;
  for (let s = from; s < to; s++) { buf.set(r, 0); buf[37] = s; r = keccak_256(buf); }
  return r;
}
function digits(msgHash) {
  const h = bytes(msgHash), d = [];
  for (let i = 0; i < 64; i++) d.push(i % 2 === 0 ? h[i >> 1] >> 4 : h[i >> 1] & 15);
  const sum = d.reduce((a, x) => a + (W_MAX - x), 0);
  d.push((sum >> 8) & 15, (sum >> 4) & 15, sum & 15);
  return d;
}
const wotsSk = (master, epoch, leaf, chain) => shake("wots", [master, be(epoch, 4), be(leaf, 4), new Uint8Array([chain])], 32);
export function wotsLeaf(master, epoch, leaf) {
  const ends = [];
  for (let c = 0; c < 67; c++) ends.push(walk(wotsSk(master, epoch, leaf, c), leaf, c, 0, W_MAX));
  return keccak_256(concat(...ends));
}
export function wotsTree(master, epoch, height, onProgress) {
  const n = 1 << height, levels = [[]];
  for (let i = 0; i < n; i++) { levels[0].push(wotsLeaf(master, epoch, i)); if (onProgress && i % 16 === 15) onProgress((i + 1) / n); }
  for (let h = 0; h < height; h++) { const prev = levels[h], next = []; for (let i = 0; i < prev.length; i += 2) next.push(keccak_256(concat(prev[i], prev[i + 1]))); levels.push(next); }
  return { root: hex(levels[height][0]), height, path: (leaf) => { const p = []; let i = leaf; for (let h = 0; h < height; h++) { p.push(hex(levels[h][i ^ 1])); i >>= 1; } return p; }, levels };
}
export function wotsSign(master, epoch, leaf, ah) {
  return digits(ah).map((d, c) => hex(walk(wotsSk(master, epoch, leaf, c), leaf, c, 0, d)));
}
/// Same check the contract does (for the companion and the tests).
export function wotsVerify(ah, leaf, sig, path, root) {
  const ends = digits(ah).map((d, c) => walk(bytes(sig[c]), leaf, c, d, W_MAX));
  let node = keccak_256(concat(...ends)), i = leaf;
  for (const p of path) { node = (i & 1) === 0 ? keccak_256(concat(node, bytes(p))) : keccak_256(concat(bytes(p), node)); i >>= 1; }
  return hex(node) === String(root).toLowerCase();
}

// ------------------------------------------------------------------ NIST: key data for OlympusMLDSA65
export const Q = 8380417, D = 13, K = 6, L = 5;
const mulq = (a, b) => Number((BigInt(a) * BigInt(b)) % BigInt(Q));
const brv8 = (x) => { let r = 0; for (let i = 0; i < 8; i++) r |= ((x >> i) & 1) << (7 - i); return r; };
const powq = (b, e) => { let r = 1, x = b; while (e > 0) { if (e & 1) r = mulq(r, x); x = mulq(x, x); e >>= 1; } return r; };
const ZETAS = Array.from({ length: 256 }, (_, k) => powq(1753, brv8(k)));
function ntt(w) { w = w.slice(); let m = 0; for (let len = 128; len >= 1; len >>= 1) for (let s = 0; s < 256; s += 2 * len) { const z = ZETAS[++m]; for (let j = s; j < s + len; j++) { const t = mulq(z, w[j + len]); w[j + len] = (w[j] - t + Q) % Q; w[j] = (w[j] + t) % Q; } } return w; }
function rejNttPoly(seed) { let len = 840; for (;;) { const s = shake128(seed, { dkLen: len }), out = []; for (let i = 0; i + 3 <= s.length && out.length < 256; i += 3) { const v = s[i] | (s[i + 1] << 8) | ((s[i + 2] & 0x7f) << 16); if (v < Q) out.push(v); } if (out.length === 256) return out; len *= 2; } }
const pack3 = (polys) => { const o = new Uint8Array(polys.length * 768); let i = 0; for (const p of polys) for (const c of p) { o[i++] = c >> 16; o[i++] = (c >> 8) & 255; o[i++] = c & 255; } return o; };
/// A = Â (6×5 polynomials, NTT domain), B = tr ‖ NTT(t1·2^13); coefficients 3 bytes big-endian. Public-key math only.
export function precompute(pk) {
  pk = bytes(pk); if (pk.length !== 1952) throw new Error("ML-DSA-65 public key must be 1952 bytes");
  const rho = pk.slice(0, 32), A = [];
  for (let r = 0; r < K; r++) for (let s = 0; s < L; s++) { const seed = new Uint8Array(34); seed.set(rho); seed[32] = s; seed[33] = r; A.push(rejNttPoly(seed)); }
  const t1 = [];
  for (let r = 0; r < K; r++) { const p = [], off = 32 + 320 * r; for (let g = 0; g < 64; g++) { let v = 0n; for (let b = 0; b < 5; b++) v |= BigInt(pk[off + 5 * g + b]) << BigInt(8 * b); for (let j = 0; j < 4; j++) p.push(Number((v >> BigInt(10 * j)) & 0x3ffn)); } t1.push(ntt(p.map((c) => mulq(c, 1 << D)))); }
  const B = new Uint8Array(64 + K * 768); B.set(shake256(pk, { dkLen: 64 })); B.set(pack3(t1), 64);
  return { A: pack3(A), B };
}

// ------------------------------------------------------------------ the vault's secret state (kept offline)
/// Everything the offline machine needs to make proofs for one vault. Counters follow the chain (sync).
export function newVaultState({ mnemonic, chainId, mode = 0, chainLen = 512, wotsHeight = 8, guardian, evacuateTo, label = "Vault" }) {
  const master = masterFromMnemonic(mnemonic), keys = deriveKeys(master);
  const chain = chainOf(master, 0, chainLen), tree = wotsTree(master, 0, wotsHeight);
  return { v: 1, label, chainId, mode, epoch: 0, chainLen, wotsHeight, chainHead: chain.head, wotsRoot: tree.root, nonce: 0, chainUsed: 0, nextLeaf: 0,
    identity: keys.identity, guardian: guardian || "0x" + "00".repeat(20), evacuateTo: evacuateTo || "0x" + "00".repeat(20), vault: null, history: [] };
}

/// The genesis the companion deploys from: both ML-DSA-65 and SLH-DSA-128s sign every value, guardian and cold address included.
export function genesisStatement(g) {
  return shake("genesis", [be(g.chain_id, 8), bytes(g.identity), bytes(g.chain_head), be(g.chain_len, 4), bytes(g.wots_root), new Uint8Array([g.wots_height]), new Uint8Array([g.mode]),
    bytes(g.guardian), bytes(g.evacuate_to), bytes(g.ml_dsa_public), bytes(g.slh_dsa_public), bytes(g.ml_kem_public)]);
}
export function makeGenesis(mnemonic, st) {
  const master = masterFromMnemonic(mnemonic), k = deriveKeys(master);
  const g = { type: "genesis", chain_id: st.chainId, identity: k.identity, mode: st.mode, chain_head: st.chainHead, chain_len: st.chainLen, wots_root: st.wotsRoot, wots_height: st.wotsHeight,
    guardian: st.guardian, evacuate_to: st.evacuateTo, ml_dsa_public: hex(k.dsa.publicKey), slh_dsa_public: hex(k.slh.publicKey), ml_kem_public: hex(k.kem.publicKey) };
  const stm = genesisStatement(g);
  return { ...g, statement: hex(stm), dsa_sig: hex(dsaSign(k.dsa.secretKey, stm)), slh_sig: hex(slhSign(k.slh.secretKey, stm)) };
}
export function verifyGenesis(g, chainId) {
  for (const f of ["identity", "chain_head", "wots_root", "guardian", "evacuate_to", "ml_dsa_public", "slh_dsa_public", "ml_kem_public", "statement", "dsa_sig", "slh_sig"]) if (!g?.[f]) throw new Error(`genesis is missing ${f}`);
  if (chainId != null && Number(g.chain_id) !== Number(chainId)) throw new Error(`this genesis is for chain ${g.chain_id}, not ${chainId}`);
  if (hex(keccak_256(bytes(g.ml_dsa_public))) !== g.identity.toLowerCase()) throw new Error("the identity is not the hash of the ML-DSA-65 key");
  const stm = genesisStatement(g);
  if (hex(stm) !== g.statement.toLowerCase()) throw new Error("the genesis statement does not match its fields");
  if (!dsaVerify(g.dsa_sig, stm, g.ml_dsa_public)) throw new Error("the ML-DSA-65 signature on the genesis is wrong");
  if (!slhVerify(g.slh_sig, stm, g.slh_dsa_public)) throw new Error("the SLH-DSA-128s signature on the genesis is wrong");
  return true;
}

/// Signs one owner action offline. Returns the bundle the companion relays. Advances the local counters (the action is
/// spent on chain as soon as its proof checks, even if the action itself fails, so the offline side never reuses a proof).
export function signAction(mnemonic, st, { kind, data, mode = st.mode }) {
  if (!st.vault) throw new Error("deploy the vault first");
  const master = masterFromMnemonic(mnemonic), k = deriveKeys(master);
  const dataHex = hex(bytes(data)), ah = actionHash({ chainId: st.chainId, vault: st.vault, nonce: st.nonce, kind, data: dataHex });
  const b = { type: "action", v: 1, vault: st.vault, chain: st.chainId, nonce: st.nonce, kind, data: dataHex, action_hash: ah, mode: MODE_NAME[mode], identity_sig: hex(dsaSign(k.dsa.secretKey, ah)) };
  if (mode === 0) {
    if (st.chainUsed + 1 === st.chainLen && kind !== KIND.Rotate && kind !== KIND.SetMode) throw new Error("only one hash-chain link is left: rotate keys first");
    if (st.chainUsed + 1 === st.chainLen && kind === KIND.SetMode && BigInt(dataHex) === 0n) throw new Error("only one hash-chain link is left: rotate keys or switch to STRICT/NIST, not FAST");
    const pre = chainOf(master, st.epoch, st.chainLen).link(st.chainUsed);
    b.preimage = pre; b.commitment = commitment(ah, pre); st.chainUsed += 1;
  } else if (mode === 1) {
    const leaf = st.nextLeaf; if (leaf >= 1 << st.wotsHeight) throw new Error("no one-time keys left: rotate first");
    const tree = wotsTree(master, st.epoch, st.wotsHeight);
    b.leaf = leaf; b.wots_sig = wotsSign(master, st.epoch, leaf, ah); b.path = tree.path(leaf); st.nextLeaf = leaf + 1;
  } else if (mode === 2) {
    b.dsa_sig = b.identity_sig;
  } else throw new Error("unknown mode");
  if (kind === KIND.Rotate) b.slh_sig = hex(slhSign(k.slh.secretKey, ah));
  st.nonce += 1;
  st.history.unshift({ t: Date.now(), nonce: b.nonce, kind, mode: b.mode, ah });
  return b;
}
/// After a Rotate is mined: the next epoch's chain and tree. Call before signing the Rotate to get its data.
export function rotation(mnemonic, st, { chainLen = st.chainLen, wotsHeight = st.wotsHeight } = {}) {
  const master = masterFromMnemonic(mnemonic), e = st.epoch + 1;
  if (wotsHeight !== st.wotsHeight) throw new Error("the tree height is fixed for the life of the vault");
  const head = chainOf(master, e, chainLen).head, root = wotsTree(master, e, wotsHeight).root;
  return { data: hex(actionData.rotate({ head, len: chainLen, root })), apply: () => { st.epoch = e; st.chainHead = head; st.chainLen = chainLen; st.chainUsed = 0; st.wotsRoot = root; st.nextLeaf = 0; } };
}

// ------------------------------------------------------------------ QR frames: OLY1/<i>/<n>/<crc32 hex>/<base32 chunk>
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(b) { let bits = 0, v = 0, o = ""; for (const x of b) { v = (v << 8) | x; bits += 8; while (bits >= 5) { o += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits) o += B32[(v << (5 - bits)) & 31]; return o; }
export function unbase32(s) { let bits = 0, v = 0; const o = []; for (const c of s) { const i = B32.indexOf(c); if (i < 0) throw new Error("bad base32"); v = (v << 5) | i; bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return new Uint8Array(o); }
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0"); };
export function toFrames(obj, chunk = 480) {
  const data = enc.encode(JSON.stringify(obj)), s = base32(data), crc = crc32(data), n = Math.max(1, Math.ceil(s.length / chunk));
  return Array.from({ length: n }, (_, i) => `OLY1/${i + 1}/${n}/${crc}/${s.slice(i * chunk, (i + 1) * chunk)}`);
}
/// Collects frames in any order; returns the object once all are in and the CRC matches.
export function frameCollector() {
  const got = new Map(); let total = 0, crc = "";
  return {
    add(f) {
      const m = /^OLY1\/(\d+)\/(\d+)\/([0-9a-f]{8})\/([A-Z2-7]*)$/.exec(String(f).trim());
      if (!m) throw new Error("not an Olympus frame");
      if (crc && m[3] !== crc) { got.clear(); }
      crc = m[3]; total = +m[2]; got.set(+m[1], m[4]);
      if (got.size < total) return { done: false, have: got.size, total };
      const data = unbase32(Array.from({ length: total }, (_, i) => got.get(i + 1)).join(""));
      if (crc32(data) !== crc) throw new Error("the frames don't add up (CRC): show the QR again");
      return { done: true, value: JSON.parse(new TextDecoder().decode(data)) };
    },
    progress: () => ({ have: got.size, total }),
  };
}

// ------------------------------------------------------------------ status sealed to the vault's ML-KEM-768 key
export function sealSync(view, kemPublic, nonce24) {
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(bytes(kemPublic));
  const key = shake("sync", [sharedSecret]);
  const sealed = xchacha20poly1305(key, nonce24, enc.encode("olympus/sync")).encrypt(enc.encode(JSON.stringify(view)));
  return { type: "sync-kem", ct: hex(cipherText), nonce: hex(nonce24), sealed: hex(sealed) };
}
export function openSync(mnemonic, s) {
  const k = deriveKeys(masterFromMnemonic(mnemonic));
  const ss = ml_kem768.decapsulate(bytes(s.ct), k.kem.secretKey), key = shake("sync", [ss]);
  return JSON.parse(new TextDecoder().decode(xchacha20poly1305(key, bytes(s.nonce), enc.encode("olympus/sync")).decrypt(bytes(s.sealed))));
}

// ------------------------------------------------------------------ Shamir 2-of-3 over GF(256), on the seed's 32-byte entropy
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
(() => { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0); x &= 255; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; })();
const gmul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0), gdiv = (a, b) => (a ? EXP[(LOG[a] + 255 - LOG[b]) % 255] : 0);
/// Three shares, any two rebuild the seed. Each share is printed as 24 words plus its number (1, 2 or 3).
export function shamirSplit(mnemonic, rand32) {
  const s = entropyOf(mnemonic), r = bytes(rand32);
  return [1, 2, 3].map((x) => ({ x, words: entropyToMnemonic(Uint8Array.from(s, (v, i) => v ^ gmul(r[i], x)), wordlist) }));
}
export function shamirJoin(a, b) {
  const ya = mnemonicToEntropy(normal(a.words), wordlist), yb = mnemonicToEntropy(normal(b.words), wordlist);
  // f(0) = ya·xb/(xa^xb) ^ yb·xa/(xa^xb)  (degree-1 Lagrange in GF(256))
  const den = a.x ^ b.x, la = gdiv(b.x, den), lb = gdiv(a.x, den);
  return entropyToMnemonic(Uint8Array.from(ya, (v, i) => gmul(v, la) ^ gmul(yb[i], lb)), wordlist);
}

// ------------------------------------------------------------------ local encryption of the offline state (password, plus a decoy under the duress password)
// v2: scrypt (N=2^17, r=8, p=1, 128 MiB) so a stolen file is memory-hard to guess on GPUs; v1 (iterated SHAKE) still opens
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, dkLen: 32, maxmem: 2 ** 28 };
function localKey(password, salt, v) {
  if (v === 2) return scrypt(concat(enc.encode("olympus/local\0"), enc.encode(password)), salt, SCRYPT);
  let k = shake256(concat(enc.encode("olympus/local\0"), salt, enc.encode(password)), { dkLen: 32 });
  for (let i = 0; i < 65536; i++) k = shake256(concat(k, salt), { dkLen: 32 });
  return k;
}
export function sealLocal(password, obj, salt16, nonce24) {
  const k = localKey(password, bytes(salt16), 2);
  return { v: 2, kdf: "scrypt-n17-r8-p1", salt: hex(salt16), nonce: hex(nonce24), box: hex(xchacha20poly1305(k, nonce24).encrypt(enc.encode(JSON.stringify(obj)))) };
}
export function openLocal(password, file) {
  const k = localKey(password, bytes(file.salt), Number(file.v) === 2 ? 2 : 1);
  return JSON.parse(new TextDecoder().decode(xchacha20poly1305(k, bytes(file.nonce)).decrypt(bytes(file.box))));
}
export { eqBytes };
