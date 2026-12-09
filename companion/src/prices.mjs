// Dollar prices for the Guardian's rules. Stablecoins count as $1. The network's coin comes from OLYMPUS_NATIVE_USD
// (a fixed price, for tests or a pinned value) or the Coinbase spot price (60 s cache). Other tokens only count when
// OLYMPUS_TOKEN_PRICES lists them ("0xToken=1.25,0xOther=0.004").
const cache = new Map();
export async function nativeUsd(symbol = "ETH") {
  if (process.env.OLYMPUS_NATIVE_USD) return Number(process.env.OLYMPUS_NATIVE_USD) || null;
  const c = cache.get(symbol);
  if (c && Date.now() - c.at < 60_000) return c.v;
  try {
    const j = await (await fetch(`https://api.coinbase.com/v2/prices/${symbol}-USD/spot`, { signal: AbortSignal.timeout(6000) })).json();
    const v = Number(j?.data?.amount);
    if (v > 0) { cache.set(symbol, { at: Date.now(), v }); return v; }
  } catch {}
  return c?.v ?? null;
}
export function tokenUsd(address) {
  for (const pair of String(process.env.OLYMPUS_TOKEN_PRICES || "").split(",")) {
    const [a, p] = pair.split("=").map((s) => s?.trim());
    if (a && p && a.toLowerCase() === String(address).toLowerCase() && Number(p) > 0) return Number(p);
  }
  return null;
}
/// raw token amount -> micro-dollars (bigint), given a dollar price per whole token
export const toMicroUsd = (amount, decimals, price) => (BigInt(amount) * BigInt(Math.round(price * 1e6))) / 10n ** BigInt(decimals);
/// "12.5" dollars -> micro-dollars
export function usdToMicro(v) {
  const s = String(v ?? "").trim().replace(/^\$/, "");
  const m = /^(\d+)(?:\.(\d{0,6}))?$/.exec(s);
  if (!m) throw new Error(`not a dollar amount: ${v}`);
  return BigInt(m[1]) * 1_000_000n + BigInt((m[2] || "").padEnd(6, "0") || "0");
}
export const microToUsd = (m) => { m = BigInt(m); const f = (m % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, ""); return `${m / 1_000_000n}${f ? "." + f : ""}`; };
