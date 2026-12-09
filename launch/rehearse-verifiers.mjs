// launch/verifiers.mjs end to end on local Hardhat chains that use the six networks' ids. Writes nothing into web/site.
//   node launch/rehearse-verifiers.mjs
import { run, NETWORKS, MLDSA_ADDRESS } from "./verifiers.mjs";
import { startNode, tmp } from "../companion/test/helpers.mjs";
import { readFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
const { parseEther } = createRequire(new URL("../companion/package.json", import.meta.url))("viem");
const { privateKeyToAccount } = createRequire(new URL("../companion/package.json", import.meta.url))("viem/accounts");

const t0 = Date.now(), state = tmp("verifiers-rehearsal"), nodes = [];
let code = 0;
try {
  for (const [i, n] of NETWORKS.entries()) nodes.push({ n, node: await startNode(8580 + i, n.chainId) });
  const nets = nodes.map(({ n, node }) => ({ ...n, rpc: node.rpc }));
  const site = join(state, "site"); mkdirSync(join(site, "proof"), { recursive: true }); copyFileSync(new URL("../web/site/proof/evidence.json", import.meta.url), join(site, "proof/evidence.json"));
  const o = { state, site, networks: nets, sourcify: false, write: true, log: () => {} };
  const first = await run(o);
  const unfunded = first.report.every((r) => /FUND ME/.test(r.status));
  const dep = privateKeyToAccount(readFileSync(join(state, "deployer.key"), "utf8").trim()).address;
  for (const { node } of nodes) await node.wallet(0).sendTransaction({ to: dep, value: parseEther("2") });
  const second = await run(o), again = await run(o);
  let codeAt = 0; for (const { node } of nodes) if (await node.pub.getCode({ address: MLDSA_ADDRESS })) codeAt++;
  const E = JSON.parse(readFileSync(join(site, "proof/evidence.json"), "utf8"));
  const checks = { evidenceRows: E.chains.filter((c) => c.verifier === MLDSA_ADDRESS).length, githubKept: !!E.github, unfundedFirst: unfunded, deployed: second.report.filter((r) => r.deployed).length, codeAtPinned: codeAt, rerunNoNewTx: again.report.every((r) => /^deployed/.test(r.status)) };
  console.log(JSON.stringify(checks));
  const ok = checks.evidenceRows === 6 && checks.githubKept && checks.unfundedFirst && checks.deployed === 6 && checks.codeAtPinned === 6 && checks.rerunNoNewTx;
  console.log(ok ? `VERIFIERS REHEARSAL PASSED (${((Date.now() - t0) / 1000).toFixed(0)} s)` : "VERIFIERS REHEARSAL FAILED"); code = ok ? 0 : 1;
} catch (e) { console.error("VERIFIERS REHEARSAL FAILED: " + (e.stack || e.message)); code = 1; }
finally { for (const { node } of nodes) node.stop(); process.exit(code); }
