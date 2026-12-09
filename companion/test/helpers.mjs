// Test helpers: a local Hardhat node (from ../contracts), the well-known Hardhat test accounts, and the companion as
// a child process. Nothing here talks to a real network.
import { spawn } from "node:child_process";
import { request } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(here, "..");
export const CONTRACTS = resolve(ROOT, "../contracts");
export const CREATE2 = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
export const CREATE2_CODE = "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";
// The public Hardhat development keys (from its "test test … junk" mnemonic). Test-only, never funded anywhere real.
export const KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
  "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
  "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356",
];
export const ACC = KEYS.map((k) => privateKeyToAccount(k));
export const tmp = (name) => mkdtempSync(join(tmpdir(), `olympus-${name}-`));
// children die with the test process, even when a test run is cut short
const children = new Set();
process.on("exit", () => { for (const c of children) try { c.kill(); } catch {} });
const track = (p) => (children.add(p), p.on("exit", () => children.delete(p)), p);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const artifact = (path) => JSON.parse(readFileSync(join(CONTRACTS, "artifacts/contracts", path), "utf8"));

export async function startNode(port = 8549, chainId = 31337) {
  const proc = track(spawn(process.execPath, [join(CONTRACTS, "node_modules/hardhat/internal/cli/cli.js"), "node", "--port", String(port)], { cwd: CONTRACTS, env: { ...process.env, HARDHAT_CHAIN_ID: String(chainId) }, stdio: ["ignore", "pipe", "pipe"] }));
  let out = "";
  await new Promise((ok, bad) => {
    const t = setTimeout(() => bad(new Error("hardhat node did not start:\n" + out)), 60_000);
    proc.stdout.on("data", (d) => { out += d; if (/Started HTTP and WebSocket JSON-RPC server/.test(out)) { clearTimeout(t); ok(); } });
    proc.stderr.on("data", (d) => (out += d));
    proc.on("exit", (c) => { clearTimeout(t); bad(new Error(`hardhat node exited ${c}:\n${out}`)); });
  });
  // keep the tail of the node's output, and say so if it dies under a test
  let tail = ""; const keep = (d) => { tail = (tail + d).slice(-4000); };
  proc.stdout.removeAllListeners("data"); proc.stdout.on("data", keep); proc.stderr.on("data", keep);
  let stopping = false;
  proc.on("exit", (c, sig) => { if (!stopping) console.error(`hardhat node exited (${c ?? sig}):
${tail}`); });
  const rpc = `http://127.0.0.1:${port}`;
  const chain = defineChain({ id: chainId, name: "hardhat", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
  const pub = createPublicClient({ chain, transport: http(rpc, { timeout: 60_000 }), pollingInterval: 100 });
  const wallet = (i) => createWalletClient({ account: ACC[i], chain, transport: http(rpc, { timeout: 60_000 }) });
  const call = (method, params = []) => pub.request({ method, params });
  await call("hardhat_setCode", [CREATE2, CREATE2_CODE]);
  // blocks keep coming like on a real chain (a FAST reveal needs a block after its commit); automine stays on
  await call("evm_setIntervalMining", [1000]);
  return { proc, rpc, pub, wallet, call, stop: () => { stopping = true; proc.kill(); } };
}

/// Deploys a contract and waits for it. Returns its address.
export async function deploy(node, i, art, args = []) {
  const hash = await node.wallet(i).deployContract({ abi: art.abi, bytecode: art.bytecode, args });
  const r = await node.pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error("deploy failed");
  return r.contractAddress;
}
export async function send(node, i, req) {
  const hash = await node.wallet(i).writeContract(req);
  const r = await node.pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${req.functionName} reverted`);
  return r;
}

/// Runs `olympus companion` in a child process and waits until it listens. Returns its URL and local token.
export async function startCompanion(env, port) {
  const proc = track(spawn(process.execPath, [join(ROOT, "bin/olympus.mjs"), "companion", "--port", String(port)], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] }));
  let out = "";
  const token = await new Promise((ok, bad) => {
    const t = setTimeout(() => bad(new Error("companion did not start:\n" + out)), 30_000);
    proc.stdout.on("data", (d) => { out += d; const m = /#token=([0-9a-f]+)/.exec(out); if (m) { clearTimeout(t); ok(m[1]); } });
    proc.stderr.on("data", (d) => (out += d));
    proc.on("exit", (c) => { clearTimeout(t); bad(new Error(`companion exited ${c}:\n${out}`)); });
  });
  const url = `http://127.0.0.1:${port}`;
  // node:http without keep-alive: no stale sockets after long CPU-bound signing, and the Host header can be set
  const api = (path, body, { method = body ? "POST" : "GET", headers = {}, auth = true } = {}) => new Promise((ok, bad) => {
    const data = body ? JSON.stringify(body) : null;
    const req = request(url + path, { method, agent: false, headers: { "content-type": "application/json", ...(auth ? { "x-olympus-token": token } : {}), ...(data ? { "content-length": Buffer.byteLength(data) } : {}), ...headers } }, (res) => {
      let text = ""; res.setEncoding("utf8"); res.on("data", (c) => (text += c));
      res.on("end", () => { let json; try { json = JSON.parse(text); } catch { json = text; } ok({ status: res.statusCode, json }); });
    });
    req.on("error", bad); if (data) req.write(data); req.end();
  });
  return { proc, url, token, api, log: () => out, stop: () => proc.kill() };
}

/// Runs the CLI once and returns { code, out }.
export function cli(args, env) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [join(ROOT, "bin/olympus.mjs"), ...args], { env: { ...process.env, ...env } });
    let out = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (out += d));
    p.on("exit", (code) => ok({ code, out }));
  });
}

/// Polls `fn` until it returns something truthy.
export async function until(fn, ms = 30_000, step = 250) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error("timed out waiting"); await sleep(step); }
}
