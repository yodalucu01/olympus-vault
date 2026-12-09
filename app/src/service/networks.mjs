// The seven networks a vault can live on (same table as the companion, without RPCs: the app never talks to a chain).
export const NATIVE = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const t = (symbol, address, decimals) => ({ symbol, address, decimals });
export const NETWORKS = [
  { id: 4663, name: "Robinhood Chain", native: "ETH", live: true, assets: [t("USDG", "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", 6)] },
  { id: 1, name: "Ethereum", native: "ETH", assets: [t("USDC", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", 6), t("USDT", "0xdAC17F958D2ee523a2206206994597C13D831ec7", 6)] },
  { id: 8453, name: "Base", native: "ETH", assets: [t("USDC", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", 6)] },
  { id: 42161, name: "Arbitrum One", native: "ETH", assets: [t("USDC", "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", 6), t("USDT0", "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", 6)] },
  { id: 10, name: "OP Mainnet", native: "ETH", assets: [t("USDC", "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", 6), t("USDT", "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58", 6)] },
  { id: 56, name: "BNB Chain", native: "BNB", assets: [t("USDC", "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", 18), t("USDT", "0x55d398326f99059fF775485246999027B3197955", 18)] },
  { id: 137, name: "Polygon", native: "POL", assets: [t("USDC", "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", 6), t("USDT0", "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", 6)] },
];
export const networkOf = (id) => NETWORKS.find((n) => n.id === Number(id));

/// Symbols and decimals describe() should use for a network (stablecoins + the native coin).
export function tokenMeta(id, extra = []) {
  const n = networkOf(id), symbols = {}, decimals = {};
  if (n) {
    symbols[NATIVE.toLowerCase()] = n.native; decimals[NATIVE.toLowerCase()] = 18;
    for (const a of n.assets) { symbols[a.address.toLowerCase()] = a.symbol; decimals[a.address.toLowerCase()] = a.decimals; }
  }
  for (const a of extra) if (a?.address) { symbols[a.address.toLowerCase()] = a.symbol || symbols[a.address.toLowerCase()]; decimals[a.address.toLowerCase()] = Number(a.decimals); }
  return { symbols, decimals };
}
