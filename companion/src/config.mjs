// Settings come from the environment. Keys here are online "hot" keys that can only pay gas (relayer), spend inside
// an allowance (agents) or evacuate to the owner's fixed address (guardian). The vault's own keys never come online.
import { mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { homedir } from "node:os";

const env = process.env;
/// The hosted site (subscribe page, docs). A placeholder until the domain is final: change it here or with OLYMPUS_SITE.
export const SITE = (env.OLYMPUS_SITE || "https://olympus-vault.xyz").replace(/\/+$/, "");
/// The token's ticker until the studio saves the real one.
export const TOKEN_SYMBOL = "OLYMPUS";
export const DEFAULT_PORT = 5894;

export const CONFIG = {
  rpc: env.OLYMPUS_RPC || "https://rpc.mainnet.chain.robinhood.com",
  chainId: Number(env.OLYMPUS_CHAIN_ID || 4663),
  usdg: env.OLYMPUS_USDG || "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
  port: Number(env.PORT || DEFAULT_PORT),
  host: env.HOST || "127.0.0.1",
  dataDir: resolve(env.OLYMPUS_DATA || (env.OLYMPUS_CLI ? join(homedir(), ".olympus") : "./data")),
  relayerKey: env.OLYMPUS_RELAYER_KEY || "",
  guardianKey: env.OLYMPUS_GUARDIAN_KEY || "",
  pollMs: Number(env.OLYMPUS_POLL_MS || 4000),
  hosted: !!env.OLYMPUS_HOSTED,
  // Olympus fix: forwarded-for headers are only believed behind a proxy you configured (see limits.mjs clientIp).
  trustProxy: env.OLYMPUS_TRUST_PROXY === "1",
};
mkdirSync(CONFIG.dataDir, { recursive: true, mode: 0o700 });
