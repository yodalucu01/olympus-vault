// The ML-DSA-65 verifier on more networks: Ethereum, Arbitrum One, Base, OP Mainnet, BNB Chain and Polygon.
// Same bytecode through the standard CREATE2 deployer with salt 0, so it lands at the same address everywhere
// (0xe2B4E5512AD7B55a0e39C1B35A241B78f071323b, pinned by OlympusVault and the companion).
//
//   node launch/verifiers.mjs --check          read-only: CREATE2 deployer present? verifier already there? gas cost now?
//   node launch/verifiers.mjs                   deploy where the deployer is funded, verify on Sourcify, add to evidence.json
//   node launch/verifiers.mjs --only 8453,10    just these networks
//
// Uses the same deployer key as launch.mjs (launch/state/deployer.key), so one address to fund on every network.
// Resumable: finished networks are kept in launch/state/verifiers.json. Run launch.mjs first (it writes evidence.json).
import { CREATE2 } from "../companion/test/helpers.mjs";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const req = createRequire(new URL("../companion/package.json", import.meta.url));
const { createPublicClient, createWalletClient, http, defineChain, formatEther, getContractAddress } = req("viem");
const { privateKeyToAccount, generatePrivateKey } = req("viem/accounts");

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = resolve(HERE, "..");
export const MLDSA_ADDRESS = "0xe2B4E5512AD7B55a0e39C1B35A241B78f071323b";
export const NETWORKS = [
  { chainId: 1, name: "Ethereum", native: "ETH", rpc: "https://ethereum-rpc.publicnode.com", explorer: "https://etherscan.io" },
  { chainId: 42161, name: "Arbitrum One", native: "ETH", rpc: "https://arb1.arbitrum.io/rpc", explorer: "https://arbiscan.io" },
  { chainId: 8453, name: "Base", native: "ETH", rpc: "https://mainnet.base.org", explorer: "https://basescan.org" },
  { chainId: 10, name: "OP Mainnet", native: "ETH", rpc: "https://mainnet.optimism.io", explorer: "https://optimistic.etherscan.io" },
  { chainId: 56, name: "BNB Chain", native: "BNB", rpc: "https://bsc-dataseed.bnbchain.org", explorer: "https://bscscan.com" },
  { chainId: 137, name: "Polygon", native: "POL", rpc: "https://polygon-bor-rpc.publicnode.com", explorer: "https://polygonscan.com" },
];

const art = () => JSON.parse(readFileSync(join(ROOT, "contracts/artifacts/contracts/OlympusMLDSA65.sol/OlympusMLDSA65.json"), "utf8"));
const initData = () => "0x" + "00".repeat(32) + art().bytecode.slice(2);

export async function run(o = {}) {
  const opt = { state: join(HERE, "state"), site: join(ROOT, "web/site"), networks: NETWORKS, check: false, sourcify: true, write: true, margin: 1.5, log: console.log, ...o };
  const log = opt.log;
  const computed = getContractAddress({ opcode: "CREATE2", from: CREATE2, salt: "0x" + "00".repeat(32), bytecode: art().bytecode });
  if (computed.toLowerCase() !== MLDSA_ADDRESS.toLowerCase()) throw new Error(`compiled verifier lands at ${computed}, not the pinned ${MLDSA_ADDRESS}: rebuild from the repository as-is`);
  mkdirSync(opt.state, { recursive: true });
  const kf = join(opt.state, "deployer.key");
  if (!existsSync(kf)) { if (opt.check) { log("no deployer key yet (launch.mjs makes it); checking with a throwaway address"); } else writeFileSync(kf, generatePrivateKey(), { mode: 0o600 }); }
  const deployer = privateKeyToAccount(existsSync(kf) ? readFileSync(kf, "utf8").trim() : generatePrivateKey());
  const SF = join(opt.state, "verifiers.json");
  const st = existsSync(SF) ? JSON.parse(readFileSync(SF, "utf8")) : {};
  const save = () => { if (!opt.check) writeFileSync(SF, JSON.stringify(st, null, 2)); };
  log(`verifier ${MLDSA_ADDRESS} (checked against the compiled bytecode) · deployer ${deployer.address}`);

  const report = [];
  for (const n of opt.networks) {
    const r = { chainId: n.chainId, name: n.name };
    try {
      const chain = defineChain({ id: n.chainId, name: n.name, nativeCurrency: { name: n.native, symbol: n.native, decimals: 18 }, rpcUrls: { default: { http: [n.rpc] } } });
      const pub = createPublicClient({ chain, transport: http(n.rpc, { timeout: 60_000, retryCount: 3 }) });
      if (Number(await pub.getChainId()) !== n.chainId) throw new Error("RPC is not chain " + n.chainId);
      r.create2 = !!(await pub.getCode({ address: CREATE2 }));
      r.deployed = !!(await pub.getCode({ address: MLDSA_ADDRESS }));
      const gasPrice = await pub.getGasPrice();
      const gas = r.deployed ? 0n : await pub.estimateGas({ account: deployer.address, to: CREATE2, data: initData() }).catch(() => 6_500_000n);
      const need = BigInt(Math.ceil(Number(gas * gasPrice) * opt.margin));
      const bal = await pub.getBalance({ address: deployer.address });
      Object.assign(r, { gas: gas.toString(), gasPriceGwei: Number(gasPrice) / 1e9, need: formatEther(need), have: formatEther(bal), native: n.native });
      if (!r.create2) throw new Error("no CREATE2 deployer at " + CREATE2);
      if (!opt.check && !r.deployed) {
        if (bal < need) { r.status = `FUND ME: ${formatEther(need)} ${n.native} to ${deployer.address}`; report.push(r); log(`${n.name}: ${r.status}`); continue; }
        const w = createWalletClient({ account: deployer, chain, transport: http(n.rpc, { timeout: 60_000, retryCount: 3 }) });
        log(`${n.name}: deploying through CREATE2…`);
        const h = await w.sendTransaction({ to: CREATE2, data: initData(), gas: (gas * 12n) / 10n });
        const rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 300_000 });
        if (rc.status !== "success") throw new Error("deploy reverted " + h);
        if (!(await pub.getCode({ address: MLDSA_ADDRESS }))) throw new Error("verifier not at " + MLDSA_ADDRESS + " after " + h);
        st[n.chainId] = { ...(st[n.chainId] || {}), tx: h }; r.deployed = true; save();
      }
      if (!opt.check && r.deployed) {
        st[n.chainId] = { ...(st[n.chainId] || {}), deployed: true }; save();
        if (opt.sourcify && !/match/.test(st[n.chainId].sourcify || "")) { st[n.chainId].sourcify = await sourcify(n.chainId, MLDSA_ADDRESS).catch((e) => "error: " + e.message); save(); }
      }
      r.status = r.deployed ? `deployed${st[n.chainId]?.sourcify ? " · Sourcify " + st[n.chainId].sourcify : ""}` : `not deployed · needs about ${r.need} ${n.native}`;
    } catch (e) { r.status = "error: " + e.message.split("\n")[0]; }
    report.push(r); log(`${n.name}: ${r.status}`);
  }

  if (!opt.check && opt.write) {
    const ef = join(opt.site, "proof/evidence.json"), E = JSON.parse(readFileSync(ef, "utf8"));
    E.chains = Array.isArray(E.chains) ? E.chains : [];
    for (const n of opt.networks) {
      if (!st[n.chainId]?.deployed) continue;
      const row = { name: n.name, chainId: n.chainId, explorer: n.explorer, verifier: MLDSA_ADDRESS, verifierTx: st[n.chainId].tx || null, sourcify: { verifier: st[n.chainId].sourcify || null } };
      const i = E.chains.findIndex((c) => Number(c.chainId) === n.chainId);
      if (i >= 0) E.chains[i] = { ...E.chains[i], verifier: MLDSA_ADDRESS, sourcify: { ...(E.chains[i].sourcify || {}), verifier: row.sourcify.verifier } }; else E.chains.push(row);
    }
    E.updated = new Date().toISOString().slice(0, 10);
    writeFileSync(ef, JSON.stringify(E, null, 2) + "\n");
    log("wrote web/site/proof/evidence.json");
  }
  return { deployer: deployer.address, report };
}

async function sourcify(chainId, address) {
  const file = "contracts/OlympusMLDSA65.sol", name = "OlympusMLDSA65", dir = join(ROOT, "contracts/artifacts/build-info");
  const bi = readdirSync(dir).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8"))).find((b) => b.output?.contracts?.[file]?.[name]);
  if (!bi) throw new Error("no build info (run hardhat compile)");
  const r = await fetch(`https://sourcify.dev/server/v2/verify/${chainId}/${address}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ stdJsonInput: bi.input, compilerVersion: bi.solcLongVersion, contractIdentifier: `${file}:${name}` }) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 409) return "exact_match";
  if (!j.verificationId) throw new Error(`${r.status} ${JSON.stringify(j).slice(0, 160)}`);
  for (let i = 0; i < 60; i++) {
    await new Promise((ok) => setTimeout(ok, 5000));
    const s = await (await fetch(`https://sourcify.dev/server/v2/verify/${j.verificationId}`)).json();
    if (s.isJobCompleted) return s.contract?.match || s.contract?.runtimeMatch || (s.error ? "error: " + s.error.message : "done");
  }
  return "pending";
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), arg = (k) => { const i = a.indexOf("--" + k); return i >= 0 ? a[i + 1] : undefined; };
  const only = arg("only") ? arg("only").split(",").map(Number) : null;
  run({ check: a.includes("--check"), sourcify: !a.includes("--no-sourcify"), networks: only ? NETWORKS.filter((n) => only.includes(n.chainId)) : NETWORKS })
    .then((r) => { console.table(r.report.map((x) => ({ network: x.name, create2: x.create2, deployed: x.deployed, gasPriceGwei: x.gasPriceGwei, need: x.need && `${x.need} ${x.native}`, status: x.status }))); process.exit(0); },
      (e) => { console.error("FAILED: " + (e.stack || e.message)); process.exit(1); });
}
