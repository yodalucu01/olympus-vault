#!/usr/bin/env node
// olympus: the online half of Olympus Vault on the command line.
//   olympus companion [--port 5894]          dashboard + relayer + agents + guardian on http://127.0.0.1:5894
//   olympus token                            print the dashboard link (with this machine's local token)
//   olympus status <vault>                   a vault's network, mode, counters and balances
//   olympus networks                         the networks a vault can live on (live on Robinhood Chain)
//   olympus submit <frames.txt>              put an action signed by the offline vault on chain (fast, strict or NIST)
//   olympus nist <vault>                     set up NIST mode: the vault's ML-DSA-65 key data on chain, checked there (gas only)
//   olympus register <vault> <genesis.txt>   learn a vault's keys from its deploy QR (once, if this companion did not deploy it)
//   olympus agents                           list agents and what they may still spend
//   olympus agent new <vault> scheduled --to 0x… --amount 25 --every-hours 24
//   olympus agent new <vault> x402 --max 1   (the most it may pay per invoice)
//   olympus agent fetch <id> <url> --max 0.25    call a paid (x402) API; --max is the most this call may pay
//   olympus agent pause|resume <id>
//   olympus guardian <vault> [--max-single 1000] [--max-daily 2500] [--unknown-owner]   (dollars)
// Add --chain <id> to pick the network when the vault is not known here yet (default: Robinhood Chain, 4663).
// Agent amounts are in the network's main stablecoin (USDG on Robinhood Chain, USDC elsewhere); guardian rules in dollars.
// Keys (online, gas only): OLYMPUS_RELAYER_KEY, OLYMPUS_GUARDIAN_KEY, the same address on every network.
// Data: ~/.olympus (OLYMPUS_DATA to change). RPCs: OLYMPUS_RPC_<chain id> to use your own.
// The vault's own keys are never needed here: they stay on the offline machine.
import { readFileSync } from "node:fs";

process.env.OLYMPUS_CLI = "1";
const [cmd, ...rest] = process.argv.slice(2);
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
const flag = (name, def = null) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? (rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[i + 1] : true) : def; };
const args = rest.filter((a, i) => !a.startsWith("--") && !(i > 0 && rest[i - 1].startsWith("--") && !["--unknown-owner"].includes(rest[i - 1])));
// amounts in a token's own decimals (6 for USDG/USDC on most networks, 18 for USDC on BNB Chain)
const usd = (u, d = 6) => { const v = BigInt(u || 0), p = 10n ** BigInt(d); const f = (v % p).toString().padStart(d, "0").replace(/0+$/, ""); return `${v / p}${f ? `.${f}` : ""}`; };
const units = (s, d = 6) => { const m = String(s).match(new RegExp(`^(\\d+)(?:\\.(\\d{0,${d}}))?$`)); if (!m) throw new Error(`not an amount: ${s}`); return (BigInt(m[1]) * 10n ** BigInt(d) + BigInt((m[2] || "").padEnd(d, "0") || "0")).toString(); };
const net = async () => ({ ...(await import("../src/chains.mjs")), ...(await import("../src/vaultkeys.mjs")) });
const decOf = async (vault) => { const n = await net(); const c = n.chainOfVault(vault, flag("chain")); return { chain: c, d: n.stablesOf(c)[0].decimals }; };
const fail = (m) => { console.error(`olympus: ${m}`); process.exit(1); };
const HELP = readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n");
async function readPayload(file) {
  const text = readFileSync(file, "utf8").trim();
  if (text.startsWith("{")) return JSON.parse(text);
  const { frameCollector } = await import("../src/core.mjs");
  const col = frameCollector(); let r = null;
  for (const f of text.split(/\s+/)) if (f.startsWith("OLY1/")) r = col.add(f);
  if (!r?.done) fail(`only ${r?.have ?? 0} of ${r?.total ?? "?"} frames`);
  return r.value;
}

try {
  switch (cmd) {
    case "companion":
    case "start": {
      if (flag("port")) process.env.PORT = String(flag("port"));
      const { startServer } = await import("../src/server.mjs");
      startServer();
      break;
    }
    case "token": {
      const { localToken } = await import("../src/server.mjs");
      const { CONFIG } = await import("../src/config.mjs");
      console.log(`http://127.0.0.1:${flag("port") || CONFIG.port}/#token=${localToken()}`);
      process.exit(0);
    }
    case "status": {
      const vault = args[0] || fail("usage: olympus status <vault address>");
      const { vaultStatus } = await import("../src/chain.mjs");
      const s = await (await net()).forVault(vault, flag("chain"), () => vaultStatus(vault));
      console.log(`network      ${s.network} (${s.chain})
vault        ${s.vault}
identity     ${s.identity.slice(2, 18).toUpperCase().match(/.{4}/g).join("-")}
mode         ${["fast (hash chain)", "strict (Winternitz)", "NIST (ML-DSA-65 verified on chain)"][s.mode] || s.mode}${s.mode !== 2 ? (s.nistReady ? ", NIST mode ready" : "") : ""}
next action  #${s.nonce}
left         ${s.mode === 0 ? `${s.chainLeft} chain links` : s.mode === 1 ? `${s.oneTimeKeysLeft} one-time keys` : "no limit"}
${s.stable.symbol.padEnd(13)}${usd(s.stable.balance, s.stable.decimals)}
${s.native.symbol.padEnd(13)}${usd(s.native.balance, 18)}
guardian     ${s.guardian}
evacuates to ${s.evacuateTo}`);
      break;
    }
    case "submit": {
      const file = args[0] || fail("usage: olympus submit <file with OLY1 frames or a signed JSON bundle>");
      const bundle = await readPayload(file);
      const { submit } = await import("../src/chain.mjs");
      const { verifyBundle, describe } = await import("../src/vaultkeys.mjs");
      const { noteRelayed } = await import("../src/relayed.mjs");
      await verifyBundle(bundle);
      console.log(`relaying #${bundle.nonce}: ${describe(bundle)} (ML-DSA-65 verified${bundle.kind === 7 ? ", SLH-DSA-128s verified" : ""})`);
      // Olympus fix: recorded here too, so a running guardian's "unknown owner" rule knows this action is ours
      noteRelayed(bundle.vault, bundle.action_hash, bundle.chain);
      const r = await (await net()).onChain(bundle.chain, () => submit(bundle, (m) => console.log(`  ${m}`)));
      console.log(r.ok ? `done in block ${r.block}: ${r.tx}` : `proof spent but the action failed: ${r.tx}`);
      break;
    }
    case "nist": {
      const vault = args[0] || fail("usage: olympus nist <vault address>");
      const n = await net();
      const chain = n.chainOfVault(vault, flag("chain"));
      const k = n.keysOf(vault, chain) || fail("this companion doesn't know the vault's keys: run `olympus register <vault> <genesis>` first");
      const { nistSetup } = await import("../src/chain.mjs");
      const r = await n.onChain(chain, () => nistSetup(vault, k.dsa, (m) => console.log(`  ${m}`)));
      console.log(r.already ? "NIST mode was already set up." : `NIST mode ready: key data ${r.dataA} / ${r.dataB}, ${r.txs.reduce((s, t) => s + t.gas, 0)} gas. Switch to it in the vault app (Settings, Verification mode).`);
      break;
    }
    case "register": {
      const [vault, file] = args;
      if (!vault || !file) fail("usage: olympus register <vault> <file with the deploy QR's OLY1 frames>");
      await (await import("../src/vaultkeys.mjs")).register(vault, await readPayload(file));
      console.log(`registered ${vault}: ML-DSA-65, SLH-DSA-128s and ML-KEM-768 keys checked against the contract`);
      break;
    }
    case "agents": {
      const { listAgents } = await import("../src/agents.mjs");
      const { remaining } = await import("../src/chain.mjs");
      const list = listAgents();
      if (!list.length) console.log("no agents yet: olympus agent new <vault> scheduled|x402");
      for (const a of list) {
        const n = await net(), c = a.chain ?? n.chainOfVault(a.vault);
        const r = await n.onChain(c, () => remaining(a.vault, a.address)).catch(() => null);
        console.log(`${a.id}  ${a.kind.padEnd(9)} ${a.name.padEnd(14)} ${a.address}  ${n.CHAINS[c]?.name || c}  ${r ? `${r.today} today, ${r.total} total (token units)` : "no allowance yet"}${a.paused ? "  (paused)" : ""}`);
      }
      break;
    }
    case "agent": {
      const sub = args[0];
      if (sub === "new") {
        const [, vault, kind] = args;
        if (!vault || !kind) fail("usage: olympus agent new <vault> scheduled|x402 …");
        const { createAgent } = await import("../src/agents.mjs");
        const { chain, d } = await decOf(vault), n = await net();
        const a = await createAgent({ vault, kind, chain, name: flag("name") || kind, to: flag("to"), amount: flag("amount") && units(flag("amount"), d), everySeconds: flag("every-hours") && Math.round(Number(flag("every-hours")) * 3600), maxPerInvoice: flag("max") && units(flag("max"), d) });
        console.log(`agent ${a.id} created on ${n.CHAINS[chain]?.name || chain}: ${a.address}\nGive it an allowance in the vault app (Agents), and send it a little ${n.CHAINS[chain]?.native || "ETH"} for gas.`);
      } else if (sub === "fetch") {
        const [, id, url] = args;
        if (!id || !url || !flag("max")) fail("usage: olympus agent fetch <id> <url> --max <most this call may pay>");
        const { listAgents, agentFetch } = await import("../src/agents.mjs");
        const a = listAgents().find((x) => x.id === id) || fail("no such agent");
        const { d } = await decOf(a.vault);
        const r = await agentFetch(id, url, { max: units(flag("max"), d) });
        if (r.paid) console.log(`paid ${usd(r.paid.amount, d)} to ${r.paid.to} (${r.paid.tx})`);
        console.log(`HTTP ${r.status}\n${r.body.slice(0, 4000)}`);
      } else if (sub === "pause" || sub === "resume") {
        const { updateAgent } = await import("../src/agents.mjs");
        const a = updateAgent(args[1] || fail(`usage: olympus agent ${sub} <id>`), { paused: sub === "pause" });
        console.log(`agent ${a.id} ${a.paused ? "paused" : "running"}`);
      } else fail("usage: olympus agent new|fetch|pause|resume …");
      break;
    }
    case "guardian": {
      const vault = args[0] || fail("usage: olympus guardian <vault> [--max-single N] [--max-daily N] [--unknown-owner]");
      const { watch } = await import("../src/guardian.mjs");
      const { chain } = await decOf(vault);
      await (await import("../src/hosted.mjs")).requirePro(vault, chain);
      watch(vault, { maxSingle: flag("max-single"), maxDaily: flag("max-daily"), unknownOwner: !!flag("unknown-owner") }, chain);
      console.log(`guardian rules saved for ${vault}. They run while \`olympus companion\` is running with OLYMPUS_GUARDIAN_KEY set.`);
      break;
    }
    case "networks": {
      const { CHAINS, HOME } = await import("../src/chains.mjs");
      for (const [id, c] of Object.entries(CHAINS).sort(([a], [b]) => (Number(b) === HOME) - (Number(a) === HOME)))
        console.log(`${String(id).padEnd(6)} ${c.name.padEnd(16)} ${c.native.padEnd(4)} ${c.assets.map((a) => a.symbol).join(", ")}${Number(id) === HOME ? "   (live)" : ""}`);
      break;
    }
    case "--version":
    case "-v":
    case "version":
      console.log(pkg.version);
      break;
    default:
      console.log(HELP);
      if (cmd && !["help", "--help", "-h"].includes(cmd)) process.exit(1);
  }
} catch (e) {
  fail(e.shortMessage || e.message);
}
