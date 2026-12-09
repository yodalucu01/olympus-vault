// Chain access: reading a vault, deploying one, and putting the offline vault's signed actions on chain.
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, decodeEventLog, decodeFunctionData, defineChain, getAddress, http, keccak256, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { CONFIG } from "./config.mjs";
import { CHAINS, current, rpcOf, stableMeta, nativeOf } from "./chains.mjs";
import { dsaVerify, precompute, bytes as toBytes } from "./core.mjs";

/// Accepts an address in any letter case (people paste lowercase), rejects anything else.
export const addr = (a) => getAddress(String(a).toLowerCase());

const art = JSON.parse(readFileSync(new URL("../abi/OlympusVault.json", import.meta.url)));
export const VAULT_ABI = art.abi;
export const VAULT_ART = art;
const mlArt = JSON.parse(readFileSync(new URL("../abi/OlympusMLDSA65.json", import.meta.url)));
export const MLDSA_ABI = mlArt.abi;
/// The standard CREATE2 deployer (same address on every network); OlympusMLDSA65 is deployed through it with salt 0.
export const CREATE2_DEPLOYER = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
export const MLDSA_ADDRESS = "0xe2B4E5512AD7B55a0e39C1B35A241B78f071323b";
export const MLDSA_BYTECODE = mlArt.bytecode;
const ZERO = "0x0000000000000000000000000000000000000000";
export const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)", "event Transfer(address indexed from, address indexed to, uint256 value)"]);

// One client per network, made on first use. Which network a call goes to is the one set by onChain() (chains.mjs).
const nets = new Map();
function net(id) {
  if (!nets.has(id)) {
    const c = CHAINS[id], rpc = rpcOf(id);
    if (!rpc) throw new Error(`no RPC for network ${id}: set OLYMPUS_RPC_${id}`);
    const chain = defineChain({ id, name: c?.name || `chain ${id}`, nativeCurrency: { name: c?.native || "Ether", symbol: c?.native || "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
    nets.set(id, { chain, rpc, pub: createPublicClient({ chain, transport: http(rpc, { timeout: 60_000 }), pollingInterval: 250 }) });
  }
  return nets.get(id);
}
/// The public client of the current network (see onChain).
export const pub = new Proxy({}, { get: (_, k) => { const p = net(current()).pub; const v = p[k]; return typeof v === "function" ? v.bind(p) : v; } });

// Sends from one key go one at a time, so two requests can't pick the same nonce.
const queues = new Map();
function serial(key, fn) {
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  queues.set(key, next.catch(() => {}));
  return next;
}
export function wallet(key) {
  if (!key) throw new Error("no key configured for this role");
  const n = net(current());
  const w = createWalletClient({ account: privateKeyToAccount(key), chain: n.chain, transport: http(n.rpc, { timeout: 60_000 }) });
  const id = `${n.chain.id}:${w.account.address}`;
  return {
    account: w.account,
    writeContract: (a) => serial(id, () => w.writeContract(a)),
    sendTransaction: (a) => serial(id, () => w.sendTransaction(a)),
    deployContract: (a) => serial(id, () => w.deployContract(a)),
  };
}

const read = (vault, functionName, args = []) => pub.readContract({ address: vault, abi: VAULT_ABI, functionName, args });

/// The counters the offline vault needs to stay in step ("sync").
export async function vaultStatus(vault) {
  const [mode, nonce, chainUsed, nextLeaf, epoch, identity, guardian, evacuateTo, chainLen, wotsHeight] = await Promise.all(
    ["mode", "nonce", "chainUsed", "nextLeaf", "epoch", "identity", "guardian", "evacuateTo", "chainLen", "wotsHeight"].map((f) => read(vault, f)),
  );
  const id = current(), sm = stableMeta(id);
  const [usdg, native, dsaA] = await Promise.all([
    pub.readContract({ address: sm.address, abi: ERC20, functionName: "balanceOf", args: [vault] }).catch(() => 0n),
    pub.getBalance({ address: vault }),
    read(vault, "dsaA").catch(() => ZERO),
  ]);
  return {
    chain: id, network: CHAINS[id]?.name || `chain ${id}`, stable: { symbol: sm.symbol, address: sm.address, decimals: sm.decimals, balance: usdg.toString() },
    native: { symbol: nativeOf(id), balance: native.toString() },
    vault, mode: Number(mode), nonce: Number(nonce), chain_used: Number(chainUsed), next_leaf: Number(nextLeaf), epoch: Number(epoch),
    identity, guardian, evacuateTo, chainLeft: Number(chainLen) - Number(chainUsed), oneTimeKeysLeft: 2 ** Number(wotsHeight) - Number(nextLeaf),
    usdg: usdg.toString(),
    nistReady: dsaA !== ZERO,
  };
}

export async function remaining(vault, agent) {
  const [today, total] = await read(vault, "remaining", [agent]);
  return { today: today.toString(), total: total.toString() };
}

/// Deploys a vault from the genesis data the offline app shows (by QR) on creation.
export async function deployVault(g, { guardian, evacuateTo }) {
  const w = wallet(CONFIG.relayerKey);
  const hash = await w.deployContract({
    abi: VAULT_ABI, bytecode: art.bytecode,
    args: [g.identity, g.mode, g.chain_head, g.chain_len, g.wots_root, g.wots_height, w.account.address, addr(guardian || ZERO), addr(evacuateTo || ZERO)],
  });
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error("deployment failed");
  return { vault: r.contractAddress, tx: hash };
}

/// True when `address` runs the OlympusVault code this package ships (immutables, like the identity, masked out).
export async function isOlympusVault(address) {
  const code = String(await pub.getCode({ address }).catch(() => "0x") || "0x").toLowerCase().slice(2);
  const want = art.deployedBytecode.toLowerCase().slice(2);
  if (code.length !== want.length) return false;
  let c = code, w = want;
  for (const { start, length } of art.immutables || []) {
    const s = start * 2, e = (start + length) * 2;
    c = c.slice(0, s) + "0".repeat(e - s) + c.slice(e); w = w.slice(0, s) + "0".repeat(e - s) + w.slice(e);
  }
  return c === w;
}

/// Checks the ML-DSA-65 identity signature in a signed bundle against the vault's identity on chain.
export async function checkIdentity(bundle, mlDsaPublicHex) {
  const pk = toBytes(mlDsaPublicHex);
  if (keccak256(pk) !== (await read(bundle.vault, "identity"))) return { ok: false, reason: "this ML-DSA public key is not the vault's identity" };
  return dsaVerify(bundle.identity_sig, bundle.action_hash, pk) ? { ok: true } : { ok: false, reason: "the ML-DSA-65 signature does not match the action" };
}

const MODES = ["fast", "strict", "NIST"];
/// Puts a signed action on chain. Fast: commit, wait one block, reveal. Strict: one execute. NIST: one executeDsa.
export async function submit(bundle, log = () => {}) {
  const w = wallet(CONFIG.relayerKey);
  const vault = addr(bundle.vault);
  const st = await vaultStatus(vault);
  if (st.nonce !== Number(bundle.nonce)) throw new Error(`the vault is at nonce ${st.nonce}, this action is for nonce ${bundle.nonce}`);
  await refuseOldNative(vault, bundle);
  const expected = await read(vault, "actionHash", [bundle.kind, bundle.data]);
  if (expected !== bundle.action_hash) throw new Error("the contract hashes this action differently (wrong vault or chain?)");
  if (bundle.kind === 5 && BigInt(bundle.data) === 2n && !st.nistReady)
    throw new Error("set up NIST mode first (Vault: Set up NIST mode, `olympus nist <vault>`, or POST /api/vault/<address>/nist): the contract needs the vault's ML-DSA-65 key data on chain before it can switch");
  const want = { fast: 0, strict: 1, nist: 2 }[bundle.mode];
  if (want === undefined) throw new Error(`unknown signing mode "${bundle.mode}"`);
  if (st.mode !== want) throw new Error(`the vault is in ${MODES[st.mode]} mode and this action was signed for ${MODES[want]} mode; sync the vault app and sign it again`);
  if (bundle.mode === "nist") {
    const h = await w.writeContract({ address: vault, abi: VAULT_ABI, functionName: "executeDsa", args: [bundle.kind, bundle.data, bundle.dsa_sig || bundle.identity_sig] });
    return outcome(h, "executeDsa");
  }
  if (bundle.mode === "fast") {
    if (!bundle.commitment || !bundle.preimage) throw new Error("a fast-mode bundle needs its commitment and preimage");
    const committed = await read(vault, "commitBlock", [bundle.commitment]);
    if (committed === 0n) {
      const c = await w.writeContract({ address: vault, abi: VAULT_ABI, functionName: "commit", args: [bundle.commitment] });
      const cr = await pub.waitForTransactionReceipt({ hash: c });
      if (cr.status !== "success") throw new Error(`commit reverted (${c}): is this companion's relayer approved for the vault?`);
      log(`committed in block ${cr.blockNumber}`);
    } else log(`already committed in block ${committed}`);
    // On Arbitrum chains (Robinhood Chain) block.number in a contract is the L1 block, about 12 s apart:
    // retry until the contract accepts the reveal, i.e. until it sees a later block than the commit's.
    for (let i = 0; ; i++) {
      try { await pub.simulateContract({ address: vault, abi: VAULT_ABI, functionName: "reveal", args: [bundle.kind, bundle.data, bundle.preimage], account: w.account }); break; }
      catch (e) { if (i > 40 || !/NotCommitted/.test(e.message)) throw e; await new Promise((r) => setTimeout(r, 1500)); }
    }
    const h = await w.writeContract({ address: vault, abi: VAULT_ABI, functionName: "reveal", args: [bundle.kind, bundle.data, bundle.preimage] });
    return outcome(h, "reveal");
  }
  if (!Array.isArray(bundle.wots_sig) || bundle.wots_sig.length !== 67 || !Array.isArray(bundle.path)) throw new Error("a strict-mode bundle needs leaf, wots_sig[67] and path");
  const h = await w.writeContract({ address: vault, abi: VAULT_ABI, functionName: "execute", args: [bundle.kind, bundle.data, bundle.leaf, bundle.wots_sig, bundle.path] });
  return outcome(h, "execute");
}

/// Makes a vault ready for NIST mode, where the contract itself verifies the ML-DSA-65 signature on every action.
/// Anyone may run it (it pays gas, nothing else): it deploys OlympusMLDSA65 on this network if missing, stores the
/// public key's precomputed data, has the verifier check that data against the key in 7 transactions, and points
/// the vault at it. The vault accepts it only if the key's hash is its identity. Re-running skips what is already done.
export async function nistSetup(vault, mlDsaPublicHex, log = () => {}) {
  const w = wallet(CONFIG.relayerKey);
  const pk = toBytes(mlDsaPublicHex), pkHex = "0x" + Buffer.from(pk).toString("hex");
  if (keccak256(pk) !== (await read(vault, "identity"))) throw new Error("this ML-DSA public key is not the vault's identity");
  const MLDSA = await read(vault, "MLDSA").catch(() => { throw new Error("this vault's contract has no NIST mode"); });
  const txs = [];
  const send = async (step, p) => { const hash = await p; const r = await pub.waitForTransactionReceipt({ hash }); if (r.status !== "success") throw new Error(`${step} reverted (${hash})`); txs.push({ step, tx: hash, gas: Number(r.gasUsed) }); log(`${step}: ${hash} (${r.gasUsed} gas)`); return r; };
  if (!(await pub.getCode({ address: MLDSA }))) {
    if (!(await pub.getCode({ address: CREATE2_DEPLOYER }))) throw new Error("this network has no CREATE2 deployer at " + CREATE2_DEPLOYER);
    await send("deploy OlympusMLDSA65", w.sendTransaction({ to: CREATE2_DEPLOYER, data: "0x" + "00".repeat(32) + mlArt.bytecode.replace(/^0x/, "") }));
    if (!(await pub.getCode({ address: MLDSA }))) throw new Error("OlympusMLDSA65 did not land at the address the vault pins");
  }
  const cur = await read(vault, "dsaA");
  if (cur !== ZERO) return { vault, mldsa: MLDSA, dataA: cur, dataB: await read(vault, "dsaB"), txs, already: true };
  const { A, B } = precompute(pk);
  const stored = async (step, data) => {
    const r = await send(step, w.writeContract({ address: MLDSA, abi: MLDSA_ABI, functionName: "store", args: ["0x" + Buffer.from(data).toString("hex")] }));
    const ev = r.logs.map((l) => { try { return decodeEventLog({ abi: MLDSA_ABI, data: l.data, topics: l.topics }); } catch { return null; } }).find((e) => e?.eventName === "Stored");
    return ev.args.data;
  };
  const dataA = await stored("store key data A", A);
  const dataB = await stored("store key data B (tr, t1)", B);
  for (let part = 0; part < 7; part++) {
    const args = [pkHex, dataA, dataB, part];
    const est = await pub.estimateContractGas({ address: MLDSA, abi: MLDSA_ABI, functionName: "bind", args, account: w.account });
    await send(`bind part ${part + 1} of 7`, w.writeContract({ address: MLDSA, abi: MLDSA_ABI, functionName: "bind", args, gas: (est * 12n) / 10n }));
  }
  await send("point the vault at its key data", w.writeContract({ address: vault, abi: VAULT_ABI, functionName: "setDsaKey", args: [dataA, dataB] }));
  return { vault, mldsa: MLDSA, dataA, dataB, txs, already: false };
}

/// Vaults without the NATIVE constant can't send the network's coin: refuse such a transfer or allowance before it goes on chain.
const NATIVE_WORD = "000000000000000000000000eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
async function refuseOldNative(vault, bundle) {
  const d = String(bundle.data || "").toLowerCase().replace(/^0x/, "");
  const tokenWord = bundle.kind === 1 ? d.slice(0, 64) : bundle.kind === 2 ? d.slice(64, 128) : "";
  if (tokenWord !== NATIVE_WORD) return;
  const knows = await read(vault, "NATIVE").then(() => true, () => false);
  if (!knows) throw new Error("this vault's contract can't send the network's coin: use the Guardian evacuation to move it.");
}

async function outcome(hash, step) {
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${step} transaction reverted (${hash})`);
  const ev = r.logs.map((l) => { try { return decodeVault(l); } catch { return null; } }).find((e) => e?.eventName === "Executed");
  return { tx: hash, block: Number(r.blockNumber), ok: ev ? ev.args.ok : null, nonce: ev ? Number(ev.args.nonce) : null };
}

export const decodeVault = (l) => decodeEventLog({ abi: VAULT_ABI, data: l.data, topics: l.topics });
/// The (kind, data) of an owner action from the transaction that ran it (reveal / execute / executeDsa).
export function actionOfInput(input) {
  try { const f = decodeFunctionData({ abi: VAULT_ABI, data: input }); if (["reveal", "execute", "executeDsa"].includes(f.functionName)) return { kind: Number(f.args[0]), data: f.args[1] }; } catch {}
  return null;
}
