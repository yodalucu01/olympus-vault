// Copies abi + bytecode (+ immutable positions for the vault) from the Hardhat build into abi/.
//   node scripts/abi.mjs [path to olympus-vault/contracts]
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.argv[2] || join(here, "../../contracts"));
for (const [file, name] of [["OlympusVault.sol", "OlympusVault"], ["OlympusMLDSA65.sol", "OlympusMLDSA65"], ["OlympusPlans.sol", "OlympusPlans"]]) {
  const dir = join(root, "artifacts/contracts", file);
  const art = JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8"));
  const dbg = JSON.parse(readFileSync(join(dir, `${name}.dbg.json`), "utf8"));
  const bi = JSON.parse(readFileSync(resolve(dir, dbg.buildInfo), "utf8"));
  const out = bi.output.contracts[`contracts/${file}`][name];
  const immutables = Object.values(out.evm.deployedBytecode.immutableReferences || {}).flat();
  if ("0x" + out.evm.deployedBytecode.object !== art.deployedBytecode) throw new Error(`${name}: build-info does not match the artifact`);
  writeFileSync(join(here, "../abi", `${name}.json`), JSON.stringify({ contractName: name, abi: art.abi, bytecode: art.bytecode, deployedBytecode: art.deployedBytecode, immutables }));
  console.log(name, "abi", art.abi.length, "bytecode", art.bytecode.length, "immutables", JSON.stringify(immutables));
}
