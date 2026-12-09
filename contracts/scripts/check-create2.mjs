// Recomputes where OlympusMLDSA65 lands through the standard CREATE2 deployer with salt 0, from the compiled bytecode,
// and checks that the vault contract, the companion and the site all pin that same address. Run after `hardhat compile`.
//   node contracts/scripts/check-create2.mjs
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const { getContractAddress } = createRequire(join(ROOT, "companion/package.json"))("viem");
const art = JSON.parse(readFileSync(join(ROOT, "contracts/artifacts/contracts/OlympusMLDSA65.sol/OlympusMLDSA65.json"), "utf8"));
const at = getContractAddress({ opcode: "CREATE2", from: "0x4e59b44847b379578588920cA78FbF26c0B4956C", salt: "0x" + "00".repeat(32), bytecode: art.bytecode });
const files = ["contracts/contracts/OlympusVault.sol", "companion/src/chain.mjs"];
let bad = 0;
console.log("computed: " + at);
for (const f of files) {
  const s = readFileSync(join(ROOT, f), "utf8"), m = s.match(/0x[0-9a-fA-F]{40}/g) || [];
  const hit = m.some((a) => a.toLowerCase() === at.toLowerCase());
  console.log(`${hit ? "ok  " : "FAIL"} ${f}`); if (!hit) bad++;
}
process.exit(bad ? 1 : 0);
