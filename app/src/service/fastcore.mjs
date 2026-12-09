// A memoized layer over the shared core (core/index.mjs, copied verbatim from olympus-vault/core).
//
// Why: in JavaScript, deriving the SLH-DSA-128s key pair takes ~9 s and the core's signAction / makeGenesis / openSync
// re-derive all three keys on every call. The offline app unlocks the keys once and keeps them in memory, so these
// functions take the already-derived keys. Each one is a line-for-line mirror of the core function named next to it,
// built only from the core's own primitives (actionHash, dsaSign, slhSign, chainOf, commitment, wotsTree, wotsSign,
// genesisStatement, shake) plus the same audited @noble packages the core itself uses. The headless test checks every
// output against the core's own verifiers (verifyGenesis, dsaVerify, wotsVerify) and against the core functions.
import * as C from "../../core/index.mjs";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";

const enc = new TextEncoder();

/// Keys as plain hex (what the encrypted vault file stores) <-> the byte form the core uses.
export const keysToHex = (k) => ({
  dsa: { publicKey: C.hex(k.dsa.publicKey), secretKey: C.hex(k.dsa.secretKey) },
  slh: { publicKey: C.hex(k.slh.publicKey), secretKey: C.hex(k.slh.secretKey) },
  kem: { publicKey: C.hex(k.kem.publicKey), secretKey: C.hex(k.kem.secretKey) },
  identity: k.identity,
});
export function keysFromHex(h) {
  const b = (x) => C.bytes(x);
  const k = { dsa: { publicKey: b(h.dsa.publicKey), secretKey: b(h.dsa.secretKey) }, slh: { publicKey: b(h.slh.publicKey), secretKey: b(h.slh.secretKey) },
    kem: { publicKey: b(h.kem.publicKey), secretKey: b(h.kem.secretKey) }, identity: h.identity };
  if (C.keccakHex(k.dsa.publicKey) !== String(k.identity).toLowerCase()) throw new Error("stored keys don't match the vault identity");
  return k;
}

/// Mirror of core.newVaultState, with a progress callback for the Winternitz tree (the slow part).
export function newVaultStateK({ master, keys, chainId, mode = 0, chainLen = 512, wotsHeight = 8, guardian, evacuateTo, label = "Vault" }, onProgress) {
  const chain = C.chainOf(master, 0, chainLen), tree = C.wotsTree(master, 0, wotsHeight, onProgress);
  const st = { v: 1, label, chainId, mode, epoch: 0, chainLen, wotsHeight, chainHead: chain.head, wotsRoot: tree.root, nonce: 0, chainUsed: 0, nextLeaf: 0,
    identity: keys.identity, guardian: guardian || "0x" + "00".repeat(20), evacuateTo: evacuateTo || "0x" + "00".repeat(20), vault: null, history: [] };
  return { st, tree };
}

/// Mirror of core.makeGenesis.
export function makeGenesisK(keys, st) {
  const k = keys;
  const g = { type: "genesis", chain_id: st.chainId, identity: k.identity, mode: st.mode, chain_head: st.chainHead, chain_len: st.chainLen, wots_root: st.wotsRoot, wots_height: st.wotsHeight,
    guardian: st.guardian, evacuate_to: st.evacuateTo, ml_dsa_public: C.hex(k.dsa.publicKey), slh_dsa_public: C.hex(k.slh.publicKey), ml_kem_public: C.hex(k.kem.publicKey) };
  const stm = C.genesisStatement(g);
  return { ...g, statement: C.hex(stm), dsa_sig: C.hex(C.dsaSign(k.dsa.secretKey, stm)), slh_sig: C.hex(C.slhSign(k.slh.secretKey, stm)) };
}

/// Mirror of core.signAction. `treeOf(epoch)` returns the (cached) Winternitz tree of an epoch.
export function signActionK(master, keys, st, { kind, data, mode = st.mode }, treeOf) {
  if (!st.vault) throw new Error("deploy the vault first");
  const k = keys;
  const dataHex = C.hex(C.bytes(data)), ah = C.actionHash({ chainId: st.chainId, vault: st.vault, nonce: st.nonce, kind, data: dataHex });
  const b = { type: "action", v: 1, vault: st.vault, chain: st.chainId, nonce: st.nonce, kind, data: dataHex, action_hash: ah, mode: C.MODE_NAME[mode], identity_sig: C.hex(C.dsaSign(k.dsa.secretKey, ah)) };
  if (mode === 0) {
    if (st.chainUsed + 1 === st.chainLen && kind !== C.KIND.Rotate && kind !== C.KIND.SetMode) throw new Error("only one hash-chain link is left: rotate keys first");
    if (st.chainUsed + 1 === st.chainLen && kind === C.KIND.SetMode && BigInt(dataHex) === 0n) throw new Error("only one hash-chain link is left: rotate keys or switch to STRICT/NIST, not FAST");
    const pre = C.chainOf(master, st.epoch, st.chainLen).link(st.chainUsed);
    b.preimage = pre; b.commitment = C.commitment(ah, pre); st.chainUsed += 1;
  } else if (mode === 1) {
    const leaf = st.nextLeaf; if (leaf >= 1 << st.wotsHeight) throw new Error("no one-time keys left: rotate first");
    const tree = treeOf(st.epoch);
    b.leaf = leaf; b.wots_sig = C.wotsSign(master, st.epoch, leaf, ah); b.path = tree.path(leaf); st.nextLeaf = leaf + 1;
  } else if (mode === 2) {
    b.dsa_sig = b.identity_sig;
  } else throw new Error("unknown mode");
  if (kind === C.KIND.Rotate) b.slh_sig = C.hex(C.slhSign(k.slh.secretKey, ah));
  st.nonce += 1;
  st.history.unshift({ t: Date.now(), nonce: b.nonce, kind, mode: b.mode, ah });
  return b;
}

/// Mirror of core.openSync.
export function openSyncK(keys, s) {
  const ss = ml_kem768.decapsulate(C.bytes(s.ct), keys.kem.secretKey), key = C.shake("sync", [ss]);
  return JSON.parse(new TextDecoder().decode(xchacha20poly1305(key, C.bytes(s.nonce), enc.encode("olympus/sync")).decrypt(C.bytes(s.sealed))));
}
