// Headless end-to-end test of every app function, through the same service module the Electron worker runs.
// A simulated companion stands in for the online side: it decodes the app's QR frames, checks every proof with the
// core's own verifiers (what the companion and the contract check), and answers with ML-KEM-sealed status QRs.
//   node test/headless.mjs            (about 3-4 minutes: SLH-DSA-128s signs twice in pure JS)
import { createService } from "../src/service/service.mjs";
import * as F from "../src/service/fastcore.mjs";
import * as C from "../core/index.mjs";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { webcrypto } from "node:crypto";

let pass = 0, failN = 0; const t0 = Date.now();
const log = (ok, name, extra = "") => { ok ? pass++ : failN++; console.log(`${ok ? "pass" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); };
const check = (name, cond, extra) => log(!!cond, name, extra);
async function throws(name, fn, re) {
  try { await fn(); log(false, name, "(no error)"); }
  catch (e) { log(re ? re.test(e.message) : true, name, re && !re.test(e.message) ? `(got: ${e.message})` : ""); }
}
const section = (s) => console.log(`\n— ${s}  [${((Date.now() - t0) / 1000).toFixed(0)} s]`);
const rnd = (n) => webcrypto.getRandomValues(new Uint8Array(n));
const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
const decode = (frames) => { const col = C.frameCollector(); let r; for (const f of shuffle(frames)) r = col.add(f); return r.done ? r.value : null; };

let clock = Date.now();
const dir = mkdtempSync(join(tmpdir(), "olympus-test-"));
const svc = createService({ dataDir: dir, now: () => clock });
const PW = "correct horse battery", DURESS = "under duress 123";
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const VAULT = C.checksum("0x" + "ab".repeat(20)), AGENT = C.checksum("0x" + "a9".repeat(20)), BOB = C.checksum("0x" + "b0".repeat(20));
const GUARD = C.checksum("0x" + "6a".repeat(20)), COLD = C.checksum("0x" + "c0".repeat(20)), RELAYER = C.checksum("0x" + "7e".repeat(20));

// The simulated companion: everything it knows comes from the genesis frames.
const companion = {
  g: null,
  deploy(frames) { const g = decode(frames); C.verifyGenesis(g); this.g = g; return { type: "deployed", vault: VAULT, chain_id: g.chain_id, identity: g.identity }; },
  head: null, root: null, len: null, epoch: 0,
  checkBundle(frames) {
    const b = decode(frames), g = this.g;
    const ah = C.actionHash({ chainId: b.chain, vault: b.vault, nonce: b.nonce, kind: b.kind, data: b.data });
    const r = { ah: ah === b.action_hash, dsa: C.dsaVerify(b.identity_sig, ah, g.ml_dsa_public) };
    if (b.mode === "fast") { r.commit = C.commitment(ah, b.preimage) === b.commitment; r.link = C.keccakHex(b.preimage) === this.head; if (r.link) this.head = b.preimage; }
    if (b.mode === "strict") r.wots = C.wotsVerify(ah, b.leaf, b.wots_sig, b.path, this.root);
    if (b.mode === "nist") r.nist = C.dsaVerify(b.dsa_sig, ah, g.ml_dsa_public);
    if (b.kind === C.KIND.Rotate) r.slh = C.slhVerify(b.slh_sig, ah, g.slh_dsa_public);
    return { b, r, ok: Object.values(r).every(Boolean) };
  },
  status(view) { return C.toFrames(C.sealSync({ vault: VAULT, chain_id: this.g.chain_id, time: Math.floor(clock / 1000), ...view }, this.g.ml_kem_public, rnd(24))).join("\n"); },
};

section("first open");
let s = svc.status();
check("first open: no vault, not unlocked", !s.exists && !s.unlocked);
check("seven networks, Robinhood Chain (4663) first", svc.networks().length === 7 && svc.networks()[0].id === 4663);
await throws("sign before a vault exists is refused", () => svc.prepare({ type: "send" }), /locked/);

section("seed + create");
const seed = svc.newSeed();
check("seed: 24 words and 3 words to confirm", seed.words.length === 24 && seed.challenge.length === 3 && C.checkMnemonic(seed.words.join(" ")));
const answers = Object.fromEntries(seed.challenge.map((i) => [i, seed.words[i]]));
await throws("create before the words are confirmed is refused", () => svc.create({ password: PW }), /confirm/);
await throws("a wrong confirmation word is refused", () => svc.confirmSeed({ answers: { ...answers, [seed.challenge[0]]: "zoo" } }), /doesn't match/);
check("the right confirmation words pass", svc.confirmSeed({ answers: { ...answers, [seed.challenge[1]]: " " + seed.words[seed.challenge[1]].toUpperCase() } }).ok);
await throws("a weak password is refused", () => svc.create({ password: "short" }), /at least 8/);
await throws("a duress password equal to the password is refused", () => svc.create({ password: PW, duressPassword: PW }), /differ/);
await throws("an unknown network is refused", () => svc.create({ password: PW, chainId: 999 }), /networks/);
await throws("a Guardian without a cold address is refused", () => svc.create({ password: PW, guardian: GUARD }), /both/);
const ov = await svc.create({ password: PW, duressPassword: DURESS, chainId: 4663, mode: "fast", guardian: GUARD, evacuateTo: COLD, chainLen: 16, wotsHeight: 3, label: "Treasury" });
check("create: vault on Robinhood Chain, fast mode, 16 links, 8 one-time keys", ov.chainId === 4663 && ov.mode === "fast" && ov.links.total === 16 && ov.keys.total === 8);
check("create: Guardian and cold address kept", ov.guardian === GUARD && ov.evacuateTo === COLD);
await throws("a second create is refused", () => svc.newSeed(), /already exists/);
const fileText = readFileSync(join(dir, "vault.olympus"), "utf8"), fileJson = JSON.parse(fileText);
check("the vault file holds two sealed slots and no words or passwords", fileJson.slots.length === 2 && !seed.words.some((w) => w.length > 4 && fileText.includes(`"${w}"`)) && !fileText.includes(seed.words.slice(0, 3).join(" ")) && !fileText.includes(PW) && !fileText.includes(DURESS));
check("the vault file shows no identity in clear", !fileText.includes(ov.identity.slice(2, 20)));

section("backups");
await throws("words need the password again", () => svc.backupWords({ password: "nope nope nope" }), /wrong/);
const bw = svc.backupWords({ password: PW });
check("backup words are the seed", bw.words.join(" ") === seed.words.join(" "));
const sh = svc.backupShares({ password: PW }).shares;
const m = seed.words.join(" ");
check("Shamir: three shares of 24 words", sh.length === 3 && sh.every((x) => x.words.length === 24));
check("Shamir: any 2 of 3 rebuild the seed", [[0, 1], [0, 2], [1, 2]].every(([i, j]) => C.shamirJoin({ x: sh[i].x, words: sh[i].words.join(" ") }, { x: sh[j].x, words: sh[j].words.join(" ") }) === m));
check("Shamir: one share alone is not the seed", sh.every((x) => x.words.join(" ") !== m));

section("genesis");
await throws("signing before the vault address is set is refused", () => svc.prepare({ type: "send", amount: "1", to: BOB }), /vault address/);
const gen = svc.genesis();
check("genesis: animated frames in OLY1 format", gen.frames.length > 10 && gen.frames.every((f) => /^OLY1\/\d+\/\d+\/[0-9a-f]{8}\/[A-Z2-7]+$/.test(f)), `${gen.frames.length} frames, ${(gen.bytes / 1024).toFixed(1)} KB`);
const conf = companion.deploy(gen.frames);
check("genesis frames decode (any order) and verify with the core: ML-DSA-65 + SLH-DSA-128s", companion.g.identity === ov.identity);
check("the on-chain identity is the app's ML-DSA key", C.keccakHex(companion.g.ml_dsa_public) === ov.identity);
check("the genesis carries the Guardian and cold address", C.checksum(companion.g.guardian) === GUARD && C.checksum(companion.g.evacuate_to) === COLD);
const vg = svc.verify({ input: gen.frames.join("\n") });
check("Verify (app): genesis file checks out", vg.ok && vg.type === "genesis", vg.checks.map((c) => c.ok ? "✓" : "✗").join(""));
check("genesis is cached (second call instant)", (() => { const t = Date.now(); svc.genesis(); return Date.now() - t < 2000; })());
companion.head = companion.g.chain_head; companion.root = companion.g.wots_root; companion.len = companion.g.chain_len;
await throws("a confirmation for another vault is refused", () => svc.setVaultAddress({ input: JSON.stringify({ ...conf, identity: "0x" + "11".repeat(32) }) }), /another vault/);
const withAddr = svc.setVaultAddress({ input: JSON.stringify(conf).replace(VAULT, VAULT.slice(0, 12) + " \n " + VAULT.slice(12)) .replace(/\n/g, "\\n") });
check("vault address from the companion's confirmation (spaces pasted in are fine)", withAddr.vault === VAULT);

section("fast mode actions");
async function act(name, action, expectTitle) {
  const p = svc.prepare(action);
  const r = svc.sign({ draftId: p.draftId });
  const c = companion.checkBundle(r.frames);
  check(`${name}: review "${p.review.title}" → signed → frames → companion checks ${Object.keys(c.r).join("+")}`, p.review.title === expectTitle && c.ok && c.b.nonce === p.nonce && JSON.stringify(c.b) === JSON.stringify(r.bundle), `nonce ${p.nonce}, ${r.frames.length} frames`);
  return { p, r, c };
}
const send1 = await act("send 1.5 USDG", { type: "send", tokenKind: "stable", token: USDG, amount: "1.5", to: BOB }, "Send");
check("send review in plain words", send1.p.review.lines[0][1] === "1.5 USDG" && send1.p.review.lines[1][1] === BOB);
const vs = svc.verify({ input: send1.r.frames.join("\n") });
check("Verify (app): fast bundle, every check passes", vs.ok, vs.checks.map((c) => c.name.split(" ")[0]).join(","));
await throws("replaying a used review is refused", () => svc.sign({ draftId: send1.p.draftId }), /expired/);
const send2 = await act("send 0.25 network coin", { type: "send", tokenKind: "native", amount: "0.25", to: BOB }, "Send");
check("native amount decoded with 18 decimals", send2.p.review.lines[0][1] === "0.25 ETH");
await act("send a custom token (8 decimals)", { type: "send", tokenKind: "custom", token: "0x" + "77".repeat(20), decimals: 8, symbol: "WBTC", amount: "0.001", to: BOB }, "Send");
await throws("a bad amount is refused", () => svc.prepare({ type: "send", tokenKind: "stable", amount: "1.1234567", to: BOB }), /amount/);
await throws("a bad address is refused", () => svc.prepare({ type: "send", tokenKind: "stable", amount: "1", to: "0x1234" }), /recipient/);
const al = await act("agent allowance 5/day, 50 total, 30 days", { type: "allowance", agent: AGENT, tokenKind: "stable", daily: "5", total: "50", days: 30, recipientMode: "any", name: "Scout" }, "Allow an agent to spend");
check("allowance review: caps, recipient anyone", al.p.review.lines.some(([k, v]) => k === "Per day" && v === "5 USDG") && al.p.review.lines.some(([k, v]) => k === "Recipient" && v === "anyone"));
await throws("total cap below the daily cap is refused", () => svc.prepare({ type: "allowance", agent: AGENT, daily: "5", total: "1", days: 3 }), /total cap/);
await act("revoke the agent", { type: "revoke", agent: AGENT }, "Revoke an agent");
check("agent shows as revoked", svc.overview().agents[0].status === "revoked");
await act("set Guardian + cold address", { type: "guardian", guardian: GUARD, evacuateTo: COLD }, "Set the Guardian");
await act("approve a relayer", { type: "relayer", relayer: RELAYER, allowed: true }, "Approve a relayer");
await act("remove a relayer", { type: "relayer", relayer: RELAYER, allowed: false }, "Remove a relayer");
await throws("NIST without the companion's setup is refused (with the note)", () => svc.prepare({ type: "mode", mode: "nist" }), /NIST setup/);
await act("switch to strict mode", { type: "mode", mode: "strict" }, "Switch verification mode");
check("the switch waits for the chain (pending)", svc.overview().pendingMode === "strict" && svc.overview().mode === "fast");

section("sync (ML-KEM-sealed status)");
let o = svc.overview();
const sy = svc.sync({ input: companion.status({ nonce: o.nonce, chain_used: o.links.total - o.links.left, next_leaf: 0, mode: 1, epoch: 0, balances: [{ symbol: "USDG", address: USDG, decimals: 6, amount: "250000000" }, { symbol: "ETH", address: C.NATIVE, decimals: 18, amount: "1000000000000000000" }] }) });
check("sync: sealed to the vault's ML-KEM-768 key and opened", sy.sealed);
check("sync: mode strict, balances shown", sy.after.mode === "strict" && svc.overview().balances.length === 2 && svc.overview().pendingMode === null);
await throws("a status sealed for another vault is refused", () => svc.sync({ input: C.toFrames(C.sealSync({ vault: VAULT, nonce: 1 }, C.deriveKeys(C.masterFromMnemonic(C.newMnemonic())).kem.publicKey, rnd(24))).join("\n") }), /another vault/);

section("strict mode + rotation");
const st1 = await act("strict-mode transfer (one-time key + Merkle path)", { type: "send", tokenKind: "stable", amount: "2", to: BOB }, "Send");
check("strict bundle uses leaf 0", st1.c.b.leaf === 0 && st1.c.b.wots_sig.length === 67 && st1.c.b.path.length === 3);
check("Verify (app): strict bundle passes", svc.verify({ input: JSON.stringify(st1.r.bundle) }).ok);
const tampered = { ...st1.r.bundle, data: C.hex(C.actionData.transfer({ token: USDG, to: BOB, amount: 2000000000n })) };
const vt = svc.verify({ input: JSON.stringify(tampered) });
check("Verify (app): a tampered amount fails", !vt.ok);
o = svc.overview();
const rot = await act("rotate keys (signed with SLH-DSA-128s)", { type: "rotate", chainLen: 16 }, "Rotate one-time keys");
check("rotation bundle has an SLH-DSA signature the companion accepts", rot.c.r.slh === true);
const rotData = C.bytes(rot.r.bundle.data), newHead = C.hex(rotData.slice(0, 32)), newRoot = C.hex(rotData.slice(64, 96));
o = svc.overview();
svc.sync({ input: companion.status({ nonce: o.nonce, chain_used: 0, next_leaf: 0, mode: 1, epoch: 1 }) });
companion.root = newRoot; companion.head = newHead;
o = svc.overview();
check("rotation confirmed by status: generation 1, fresh keys", o.epoch === 1 && o.keys.left === 8 && o.links.left === 16 && o.pendingRotation === null);
await throws("an older status is refused", () => svc.sync({ input: companion.status({ nonce: 1, chain_used: 0, next_leaf: 0, mode: 1, epoch: 0 }) }), /older/);
const st2 = await act("next action uses generation 1 (leaf 0 under the new root)", { type: "send", tokenKind: "stable", amount: "1", to: BOB }, "Send");
check("generation-1 proof verifies under the rotated root", st2.c.r.wots && st2.c.b.leaf === 0);

section("NIST mode");
o = svc.overview();
svc.sync({ input: companion.status({ nonce: o.nonce, chain_used: 0, next_leaf: 1, mode: 1, epoch: 1, nist_ready: true }) });
await act("switch to NIST once the companion's setup is done", { type: "mode", mode: "nist" }, "Switch verification mode");
o = svc.overview();
svc.sync({ input: companion.status({ nonce: o.nonce, chain_used: 0, next_leaf: 2, mode: 2, epoch: 1, nist_ready: true }) });
const ni = await act("NIST transfer (ML-DSA-65 is the proof)", { type: "send", tokenKind: "stable", amount: "0.5", to: BOB }, "Send");
check("NIST bundle: dsa_sig verified, no hash proof", ni.c.r.nist && !ni.c.b.preimage && !ni.c.b.wots_sig);
await act("switch back to fast", { type: "mode", mode: "fast" }, "Switch verification mode");
svc.confirmPending({ what: "mode" });
check("manual confirm of the switch", svc.overview().mode === "fast");

section("low keys warning");
for (let i = 0; i < 15; i++) { const p = svc.prepare({ type: "relayer", relayer: RELAYER, allowed: i % 2 === 0 }); companion.checkBundle(svc.sign({ draftId: p.draftId }).frames); }
o = svc.overview();
check("links left counted and the 10% warning raised", o.links.left === 1 && o.warnLinks, `${o.links.left}/${o.links.total}`);
await throws("the last link is kept for a rotation", () => svc.prepare({ type: "send", tokenKind: "stable", amount: "1", to: BOB }), /rotate/);

section("history + export");
const h = svc.history();
check("history lists every signed action, newest first", h.length === o.nonce && h[0].nonce === o.nonce - 1 && h.every((x) => x.title));
const kept = svc.bundle({ ref: h[0].ref });
check("a kept bundle shows its QR again", decode(kept.frames).nonce === h[0].nonce);
const ex = svc.exportState({ password: "export password 1" });
const exText = JSON.stringify(ex.file);
check("export is encrypted (no identity or entropy in clear)", !exText.includes(o.identity.slice(2, 22)) && ex.file.box);
const opened = svc.openExport({ text: exText, password: "export password 1" });
check("export opens with its password and holds no secrets", opened.state.nonce === o.nonce && !JSON.stringify(opened).includes("entropy") && !JSON.stringify(opened).includes("secretKey"));
await throws("export with a wrong password doesn't open", () => svc.openExport({ text: exText, password: "wrong wrong" }), /wrong/);

section("lock, wrong password, duress");
const realNonce = o.nonce, realEpoch = o.epoch, realId = o.identity;
svc.lock();
await throws("locked: overview refuses", () => svc.overview(), /locked/);
await throws("locked: signing refuses", () => svc.sign({ draftId: "x" }), /locked/);
await throws("locked: backup refuses", () => svc.backupWords({ password: PW }), /locked/);
await throws("wrong password #1 opens nothing", () => svc.unlock({ password: "not the password" }), /wrong password/);
await throws("wrong password #2", () => svc.unlock({ password: "not the password" }), /wrong password/);
await throws("wrong password #3 starts a delay", () => svc.unlock({ password: "not the password" }), /Next try in 5 s/);
await throws("during the delay even the right password waits", () => svc.unlock({ password: PW }), /wait/);
clock += 6000;
await throws("wrong password #4 doubles the delay", () => svc.unlock({ password: "still wrong" }), /Next try in 10 s/);
clock += 11000;
const decoy = await svc.unlock({ password: DURESS });
check("the duress password opens a decoy: another identity, a deployed-looking vault", decoy.identity !== realId && /^0x[0-9a-fA-F]{40}$/.test(decoy.vault));
check("the decoy shows small balances", decoy.balances.some((b) => b.symbol === "USDG" && b.amount === "12480000") && decoy.historyCount === 3);
const dp = svc.prepare({ type: "send", tokenKind: "stable", amount: "1", to: BOB }); const dsg = svc.sign({ draftId: dp.draftId });
check("the decoy signs like a real vault (its own keys verify)", svc.verify({ input: JSON.stringify(dsg.bundle) }).ok);
svc.lock();
const back = await svc.unlock({ password: PW });
check("the real password brings the real vault back (nonce + generation kept)", back.identity === realId && back.nonce === realNonce && back.epoch === realEpoch, `nonce ${back.nonce}, generation ${back.epoch}`);
check("the decoy's signing didn't touch the real vault", back.nonce === realNonce);
await throws("change password: wrong current refused", () => svc.changePassword({ current: "nope nope", next: "new password 9" }), /wrong/);
await throws("change password: the duress password can't be reused", () => svc.changePassword({ current: PW, next: DURESS }), /different/);
svc.changePassword({ current: PW, next: "new password 9" }); svc.lock();
await throws("old password no longer opens", () => svc.unlock({ password: PW }), /wrong/);
check("new password opens the real vault", (await svc.unlock({ password: "new password 9" })).identity === realId);
check("the duress password still opens the decoy", (svc.lock(), (await svc.unlock({ password: DURESS })).identity !== realId));
svc.lock();

section("restore");
const dir2 = mkdtempSync(join(tmpdir(), "olympus-test-")), svc2 = createService({ dataDir: dir2 });
await throws("restore: 23 words refused", () => svc2.restoreWords({ words: seed.words.slice(1).join(" ") }), /24/);
await throws("restore: same share twice refused", () => svc2.restoreShares({ a: { x: 1, words: sh[0].words.join(" ") }, b: { x: 1, words: sh[0].words.join(" ") } }), /different/);
svc2.restoreShares({ a: { x: sh[2].x, words: sh[2].words.join(" ") }, b: { x: sh[0].x, words: sh[0].words.join(" ") } });
const r2 = await svc2.create({ password: PW, chainId: 4663, chainLen: 16, wotsHeight: 3 });
check("restore from shares 3 + 1: same identity (fingerprint)", r2.identity === realId, r2.fingerprint);
const dir3 = mkdtempSync(join(tmpdir(), "olympus-test-")), svc3 = createService({ dataDir: dir3 });
svc3.restoreWords({ words: "  " + seed.words.join("  ").toUpperCase() + "\n" });
check("restore from the 24 words: same identity", (await svc3.create({ password: PW, chainId: 56, chainLen: 16, wotsHeight: 3 })).identity === realId);
const f3 = JSON.parse(readFileSync(join(dir3, "vault.olympus"), "utf8"));
check("without a duress password the second slot is filler (file looks the same)", f3.slots.length === 2);
await throws("filler slot: a guess opens nothing", () => svc3.unlock({ password: "anything at all" }), /wrong/);

section("the app's signer = the core's signer");
{
  const words = C.newMnemonic(), master = C.masterFromMnemonic(words), keys = C.deriveKeys(master);
  const a = C.newVaultState({ mnemonic: words, chainId: 4663, chainLen: 8, wotsHeight: 2 }); a.vault = VAULT;
  const b = JSON.parse(JSON.stringify(a)); const tree = C.wotsTree(master, 0, 2);
  const data = C.actionData.transfer({ token: USDG, to: BOB, amount: 7n });
  const core1 = C.signAction(words, a, { kind: 1, data }), mine1 = F.signActionK(master, keys, b, { kind: 1, data }, () => tree);
  check("fast: same action hash, preimage, commitment, counters", core1.action_hash === mine1.action_hash && core1.preimage === mine1.preimage && core1.commitment === mine1.commitment && a.chainUsed === b.chainUsed && a.nonce === b.nonce);
  const core2 = C.signAction(words, a, { kind: 1, data, mode: 1 }), mine2 = F.signActionK(master, keys, b, { kind: 1, data, mode: 1 }, () => tree);
  check("strict: same Winternitz signature and Merkle path", JSON.stringify(core2.wots_sig) === JSON.stringify(mine2.wots_sig) && JSON.stringify(core2.path) === JSON.stringify(mine2.path) && a.nextLeaf === b.nextLeaf);
  check("both ML-DSA signatures verify (hedged signing, so bytes differ)", C.dsaVerify(core2.identity_sig, core2.action_hash, keys.dsa.publicKey) && C.dsaVerify(mine2.identity_sig, mine2.action_hash, keys.dsa.publicKey));
  const sealed = C.sealSync({ nonce: 9 }, keys.kem.publicKey, rnd(24));
  check("openSync: app and core open the same sealed status", F.openSyncK(keys, sealed).nonce === 9 && C.openSync(words, sealed).nonce === 9);
  const hx = F.keysFromHex(F.keysToHex(keys));
  check("stored keys round-trip and match the identity", C.hex(hx.dsa.publicKey) === C.hex(keys.dsa.publicKey));
}

for (const d of [dir, dir2, dir3]) rmSync(d, { recursive: true, force: true });
console.log(`\n${pass} passed, ${failN} failed  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
process.exit(failN ? 1 : 0);
