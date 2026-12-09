// The launch, start to finish, on a local Hardhat chain that uses Robinhood Chain's id (4663) and a mock USDG.
// Proves launch.mjs before real money goes near it. Writes nothing into web/site.   node launch/rehearse.mjs
import { run } from "./launch.mjs";
import { startNode, deploy, send, artifact, ACC, tmp } from "../companion/test/helpers.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
const { parseAbi, parseEther } = createRequire(new URL("../companion/package.json", import.meta.url))("viem");
const { privateKeyToAccount } = createRequire(new URL("../companion/package.json", import.meta.url))("viem/accounts");

const t0 = Date.now(), state = tmp("launch-rehearsal");
const node = await startNode(8571, 4663);
let code = 0;
try {
  const usdg = await deploy(node, 0, artifact("test/Mocks.sol/MockUSDG.json"));
  const o = { rpc: node.rpc, usdg, explorer: "http://local", name: "Local 4663", treasury: ACC[5].address, state, port: 5998, sourcify: false, write: false, minEth: "0.004", minUsdg: "0.2", relayerGas: "1", agentGas: "0.05" };
  const first = await run(o);
  if (!first.needsFunds) throw new Error("expected a funding request on the first run");
  const dep = privateKeyToAccount(readFileSync(join(state, "deployer.key"), "utf8").trim()).address;
  await node.wallet(0).sendTransaction({ to: dep, value: parseEther("3") });
  await send(node, 0, { address: usdg, abi: parseAbi(["function mint(address,uint256)"]), functionName: "mint", args: [dep, 200_000n] });
  const r = await run(o);
  const e = r.evidence, again = await run(o); // a re-run must change nothing
  const checks = {
    verifier: e.chains[0].verifier, plans: !!e.chains[0].plans, vault: !!e.chains[0].vault, fastTx: !!e.chains[0].transferTx,
    nistRows: e.nist.length, agentRuns: e.agents.runs.length, refusals: e.agents.runs.filter((x) => x.refusal).map((x) => x.refusal),
    rerunSameVault: again.vault === r.vault, gasEth: Number(r.gas) / 1e18,
  };
  let units = 0n; const top = await node.pub.getBlockNumber(); for (let b = 0n; b <= top; b++) units += (await node.pub.getBlock({ blockNumber: b })).gasUsed;
  checks.gasUnitsAllTxs = units.toString();
  checks.copyOfSite = join(state, "site");
  console.log(JSON.stringify(checks, null, 1));
  const ok = checks.plans && checks.vault && checks.fastTx && checks.nistRows >= 10 && checks.agentRuns === 7 && checks.refusals.length === 2 && checks.rerunSameVault;
  console.log(ok ? `REHEARSAL PASSED (${((Date.now() - t0) / 1000).toFixed(0)} s), output in ${state}` : "REHEARSAL FAILED"); code = ok ? 0 : 1;
} catch (e) { console.error("REHEARSAL FAILED: " + (e.stack || e.message)); code = 1; }
finally { node.stop(); process.exit(code); }
