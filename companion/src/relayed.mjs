// Every owner action this machine put on chain, from the dashboard or from `olympus submit`, so the guardian's
// "unknown owner" rule can tell them apart from proofs someone else holds. Kept in <data>/relayed.json (newest 5000).
import { store } from "./store.mjs";
const S = store("relayed.json", { list: [] });
const key = (chain, vault, ah) => `${Number(chain)}:${String(vault).toLowerCase()}:${String(ah).toLowerCase()}`;

/// Olympus fix: the command line records what it relays too (the original only did so in the dashboard server).
export function noteRelayed(vault, actionHash, chain) {
  S.update((d) => { const k = key(chain, vault, actionHash); if (!d.list.includes(k)) d.list.push(k); if (d.list.length > 5000) d.list = d.list.slice(-5000); });
}
export const wasRelayed = (vault, actionHash, chain) => S.read().list.includes(key(chain, vault, actionHash));
