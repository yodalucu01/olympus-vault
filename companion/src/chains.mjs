// The networks a vault can live on. Olympus is live on Robinhood Chain: plans, the token, holder perks and the studio
// are there. Each vault lives on one network, fixed by its signed genesis.
import { AsyncLocalStorage } from "node:async_hooks";
import { CONFIG } from "./config.mjs";

export const NATIVE = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
export const HOME = 4663; // Robinhood Chain

const t = (symbol, address, decimals) => ({ symbol, address, decimals });
export const CHAINS = {
  4663: { name: "Robinhood Chain", native: "ETH", rpc: "https://rpc.mainnet.chain.robinhood.com", explorer: "https://explorer.mainnet.chain.robinhood.com",
    assets: [t("USDG", "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", 6)] },
  1: { name: "Ethereum", native: "ETH", rpc: "https://ethereum-rpc.publicnode.com", explorer: "https://etherscan.io",
    assets: [t("USDC", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", 6), t("USDT", "0xdAC17F958D2ee523a2206206994597C13D831ec7", 6)] },
  8453: { name: "Base", native: "ETH", rpc: "https://mainnet.base.org", explorer: "https://basescan.org",
    assets: [t("USDC", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", 6)] },
  42161: { name: "Arbitrum One", native: "ETH", rpc: "https://arb1.arbitrum.io/rpc", explorer: "https://arbiscan.io",
    assets: [t("USDC", "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", 6), t("USDT0", "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", 6)] },
  10: { name: "OP Mainnet", native: "ETH", rpc: "https://mainnet.optimism.io", explorer: "https://optimistic.etherscan.io",
    assets: [t("USDC", "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", 6), t("USDT", "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58", 6)] },
  56: { name: "BNB Chain", native: "BNB", rpc: "https://bsc-dataseed.bnbchain.org", explorer: "https://bscscan.com",
    assets: [t("USDC", "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", 18), t("USDT", "0x55d398326f99059fF775485246999027B3197955", 18)] },
  137: { name: "Polygon", native: "POL", rpc: "https://polygon.drpc.org", explorer: "https://polygonscan.com",
    assets: [t("USDC", "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", 6), t("USDT0", "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", 6)] },
};

/// The configured network's RPC can be overridden with OLYMPUS_RPC; any network's with OLYMPUS_RPC_<chain id>.
export function rpcOf(id) {
  return process.env[`OLYMPUS_RPC_${id}`] || (Number(id) === CONFIG.chainId && process.env.OLYMPUS_RPC) || CHAINS[id]?.rpc || (Number(id) === CONFIG.chainId ? CONFIG.rpc : null);
}

/// A network this companion can serve: one of the list, or the configured one (a local test chain).
export function supported(id) {
  id = Number(id);
  if (!CHAINS[id] && id !== CONFIG.chainId) throw new Error(`network ${id} isn't supported (supported: ${Object.keys(CHAINS).join(", ")})`);
  return id;
}

/// The stablecoins of a network, the primary one first. The configured network's can be set with OLYMPUS_USDG.
export function stablesOf(id) {
  id = Number(id);
  const list = [...(CHAINS[id]?.assets || [])];
  if (id === CONFIG.chainId && process.env.OLYMPUS_USDG) {
    const a = process.env.OLYMPUS_USDG;
    const known = list.find((x) => x.address.toLowerCase() === a.toLowerCase());
    const first = known || t(process.env.OLYMPUS_USDG_SYMBOL || "USDG", a, Number(process.env.OLYMPUS_USDG_DECIMALS || 6));
    return [first, ...list.filter((x) => x !== first)];
  }
  if (!list.length) list.push(t("USDG", CONFIG.usdg, 6));
  return list;
}
/// The primary stablecoin a vault's x402 invoices are counted in.
export const stableOf = (id) => stablesOf(id)[0].address;
export const stableMeta = (id) => stablesOf(id)[0];
export const nativeOf = (id) => CHAINS[id]?.native || "ETH";
/// The network where plans, the token and holder checks live (Robinhood Chain, or a test chain).
export const homeChain = () => Number(process.env.OLYMPUS_PLANS_CHAIN || (process.env.OLYMPUS_REQUIRE_PLAN === "0" ? CONFIG.chainId : HOME));

const ctx = new AsyncLocalStorage();
/// Runs `fn` with every chain read and write going to network `id`.
export const onChain = (id, fn) => ctx.run(supported(id), fn);
export const current = () => ctx.getStore() ?? CONFIG.chainId;
