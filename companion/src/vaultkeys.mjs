// The public keys of every vault this companion relays for, kept in <data>/identities.json as { dsa, slh, kem, chain }.
// Shared by the dashboard server and the command line, so both refuse the same things: no action is relayed without a
// valid ML-DSA-65 signature, no rotation without a valid SLH-DSA-128s one.
import { CONFIG } from "./config.mjs";
import { store } from "./store.mjs";
import { vaultStatus, checkIdentity } from "./chain.mjs";
import { verifyGenesis, slhVerify, actionHash, describe as describeAction, hex, bytes } from "./core.mjs";
import { getAddress } from "viem";
import { onChain, supported, stablesOf } from "./chains.mjs";

// Keyed "<chain id>:<vault>": the same address can be two different vaults on two networks.
const S = store("identities.json", {});
const id = (vault, chain) => `${Number(chain)}:${String(vault).toLowerCase()}`;

/// The networks this companion knows a vault on.
export const chainsOf = (vault) => Object.keys(S.read()).filter((k) => k.endsWith(`:${String(vault).toLowerCase()}`)).map((k) => Number(k.split(":")[0]));

/// The network to serve a vault on: the one asked for, else the only one this companion knows it on, else the default.
export function chainOfVault(vault, asked) {
  if (asked != null && asked !== "" && asked !== true) return supported(asked);
  const known = chainsOf(vault);
  if (known.length > 1) throw new Error(`this address is a vault on several networks (${known.join(", ")}): say which with ?chain= / --chain`);
  return known[0] ?? CONFIG.chainId;
}
export const forVault = (vault, asked, fn) => onChain(chainOfVault(vault, asked), fn);
export const keysOf = (vault, chain) => S.read()[id(vault, chain ?? chainOfVault(vault))] || null;

/// Checks a genesis and returns the guardian and cold address its signatures fix.
export function checkGenesis(g, chain) {
  verifyGenesis(g, chain);
  return { guardian: getAddress(g.guardian), evacuateTo: getAddress(g.evacuate_to) };
}

/// After a deploy from a genesis this companion already checked.
export function remember(vault, g) {
  S.update((d) => { d[id(vault, g.chain_id)] = { dsa: g.ml_dsa_public, slh: g.slh_dsa_public, kem: g.ml_kem_public, chain: Number(g.chain_id) }; });
}

/// A vault deployed elsewhere: check the genesis signatures and that its identity is the one the contract holds.
export async function register(vault, g) {
  const chain = supported(g?.chain_id);
  checkGenesis(g, chain);
  const st = await onChain(chain, () => vaultStatus(vault));
  if (String(st.identity).toLowerCase() !== g.identity.toLowerCase()) throw new Error("this genesis belongs to another vault");
  remember(vault, g);
}

/// Plain words for what a bundle does (shown before it is relayed).
export function describe(bundle) {
  const symbols = {}, decimals = {};
  for (const a of stablesOf(bundle.chain)) { symbols[a.address.toLowerCase()] = a.symbol; decimals[a.address.toLowerCase()] = a.decimals; }
  const d = describeAction(bundle.kind, bundle.data, { symbols, decimals });
  return [d.title, ...d.lines.map(([k, v]) => `${k.toLowerCase()} ${v}`)].join(", ");
}

/// Throws unless the bundle carries the vault's ML-DSA-65 signature (and, for a rotation, its SLH-DSA-128s one),
/// checked against the vault on the network the bundle was signed for.
export async function verifyBundle(bundle) {
  if (bundle?.type && bundle.type !== "action") throw new Error("this is not a signed action");
  const chain = supported(bundle.chain);
  const k = keysOf(bundle.vault, chain);
  if (!k?.dsa) throw new Error("this companion doesn't know the vault's keys yet: scan its deploy QR once (dashboard: Scan, I already have a vault; command line: olympus register <vault> <genesis-frames.txt>)");
  // the hash is recomputed here too, so a bundle can't carry a signature for one action and the data of another
  const ah = actionHash({ chainId: chain, vault: bundle.vault, nonce: bundle.nonce, kind: bundle.kind, data: hex(bytes(bundle.data)) });
  if (ah !== String(bundle.action_hash).toLowerCase()) throw new Error("the action hash does not match the action's fields");
  const identity = await onChain(chain, () => checkIdentity(bundle, k.dsa));
  if (!identity.ok) throw new Error(identity.reason);
  if (bundle.kind === 7) {
    if (!k.slh) throw new Error("scan the vault's deploy QR once so this companion knows its SLH-DSA key");
    if (!bundle.slh_sig || !slhVerify(bundle.slh_sig, bundle.action_hash, k.slh)) throw new Error("the SLH-DSA-128s signature on this rotation is missing or wrong");
  }
  return identity;
}
