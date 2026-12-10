// The one-wallet launch: the owner's own wallet deployed the ML-DSA-65 verifier (CREATE2) and OlympusPlans from the owner
// panel. This needs no key at all: it checks both on chain, verifies their source on Sourcify, and writes what the site
// and the production companion read. The demo vault and agent proofs (launch.mjs) can be added later.
//   node launch/contracts-only.mjs --plans 0x… --plans-tx 0x… --site /var/www/olympus-vault/site --env-out <file>
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { ROBINHOOD, sourcify } from "./launch.mjs";
const req = createRequire(new URL("../companion/package.json", import.meta.url));
const { createPublicClient, http, getAddress } = req("viem");
const MLDSA_ADDRESS = "0xe2B4E5512AD7B55a0e39C1B35A241B78f071323b";
const a = process.argv.slice(2), arg = (k) => { const i = a.indexOf("--" + k); return i >= 0 ? a[i + 1] : undefined; };

async function main() {
  const plans = getAddress(arg("plans")), plansTx = arg("plans-tx"), site = arg("site"), envOut = arg("env-out");
  if (!/^0x[0-9a-fA-F]{64}$/.test(plansTx || "")) throw new Error("give --plans-tx");
  const pub = createPublicClient({ transport: http(ROBINHOOD.rpc, { timeout: 60_000, retryCount: 4 }) });
  if (Number(await pub.getChainId()) !== ROBINHOOD.chainId) throw new Error("the RPC is not Robinhood Chain");
  if (!(await pub.getCode({ address: MLDSA_ADDRESS }))) throw new Error("the verifier is not deployed at " + MLDSA_ADDRESS);
  const r = await pub.getTransactionReceipt({ hash: plansTx });
  if (!r || r.status !== "success" || getAddress(r.contractAddress || "0x0000000000000000000000000000000000000000") !== plans) throw new Error("--plans-tx does not deploy --plans");
  console.log(`1. verifier ${MLDSA_ADDRESS} ✓`); console.log(`2. plans ${plans} ✓ (block ${r.blockNumber}, deployed by ${r.from})`);
  const sf = {};
  for (const [name, address, file] of [["OlympusMLDSA65", MLDSA_ADDRESS, "contracts/OlympusMLDSA65.sol"], ["OlympusPlans", plans, "contracts/OlympusPlans.sol"]]) {
    sf[name] = await sourcify(ROBINHOOD.chainId, address, file, name).catch((e) => "error: " + e.message);
    console.log(`3. Sourcify ${name}: ${sf[name]}`);
  }
  const evFile = join(site, "proof/evidence.json");
  const ev = existsSync(evFile) ? JSON.parse(readFileSync(evFile, "utf8")) : {};
  ev.updated = new Date().toISOString().slice(0, 10);
  ev.github = ev.github || "https://github.com/yodalucu01/olympus-vault";
  const old = (ev.chains || []).find((c) => Number(c.chainId) === ROBINHOOD.chainId) || {};
  ev.chains = [{ ...old, name: ROBINHOOD.name, chainId: ROBINHOOD.chainId, explorer: ROBINHOOD.explorer, vault: old.vault || null, verifier: MLDSA_ADDRESS, plans, plansTx, deployer: getAddress(r.from), transferTx: old.transferTx || null,
    sourcify: { ...(old.sourcify || {}), verifier: sf.OlympusMLDSA65 || null, plans: sf.OlympusPlans || null } }, ...(ev.chains || []).filter((c) => Number(c.chainId) !== ROBINHOOD.chainId)];
  ev.nist = ev.nist || []; ev.agents = ev.agents || { runs: [] };
  mkdirSync(dirname(evFile), { recursive: true });
  writeFileSync(evFile, JSON.stringify(ev, null, 2) + "\n");
  if (envOut) writeFileSync(envOut, `OLYMPUS_PLANS=${plans}\nOLYMPUS_PLANS_FROM=${r.blockNumber}\nOLYMPUS_CHAIN_ID=${ROBINHOOD.chainId}\nOLYMPUS_USDG=${ROBINHOOD.usdg}\n`);
  console.log(`4. wrote ${evFile}`);
}
main().then(() => process.exit(0), (e) => { console.error("FAILED: " + (e.message || e)); process.exit(1); });
