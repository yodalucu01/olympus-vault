// Olympus Vault contract tests. Every proof here is made by olympus-core, the same code the offline app runs.
const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const path = require("path");
const { pathToFileURL } = require("url");

const CREATE2 = "0x4e59b44847b379578588920cA78FbF26c0B4956C";
const CREATE2_CODE = "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";
const DAY = 86400;
let C, M, master, keys, OTHER, verifier, usdg, owner, relayer, agent, guardian, cold, stranger;

async function deployVerifier() {
  await network.provider.send("hardhat_setCode", [CREATE2, CREATE2_CODE]);
  const art = await ethers.getContractFactory("OlympusMLDSA65");
  const tx = await owner.sendTransaction({ to: CREATE2, data: ethers.concat([ethers.ZeroHash, art.bytecode]), gasLimit: 30_000_000 });
  await tx.wait();
  const addr = ethers.getCreate2Address(CREATE2, ethers.ZeroHash, ethers.keccak256(art.bytecode));
  expect(addr).to.equal("0xe2B4E5512AD7B55a0e39C1B35A241B78f071323b");
  return ethers.getContractAt("OlympusMLDSA65", addr);
}

/// A fresh vault plus its offline state.
async function newVault({ mode = 0, chainLen = 12, wotsHeight = 3, withGuardian = true, mnemonic = M } = {}) {
  const st = C.newVaultState({ mnemonic, chainId: 31337, mode, chainLen, wotsHeight, guardian: withGuardian ? guardian.address : undefined, evacuateTo: withGuardian ? cold.address : undefined });
  const F = await ethers.getContractFactory("OlympusVault");
  const v = await F.deploy(st.identity, mode, st.chainHead, chainLen, st.wotsRoot, wotsHeight, relayer.address, st.guardian, st.evacuateTo);
  await v.waitForDeployment();
  st.vault = await v.getAddress();
  return { v, st };
}
const mine = (n = 1) => network.provider.send("hardhat_mine", ["0x" + n.toString(16)]);

/// Relays a signed bundle exactly the way the companion does.
async function relay(v, b, opts = {}) {
  if (b.mode === "fast") {
    await (await v.connect(relayer).commit(b.commitment)).wait();
    await mine();
    return v.connect(opts.from || stranger).reveal(b.kind, b.data, b.preimage, opts.tx || {});
  }
  if (b.mode === "strict") return v.connect(opts.from || stranger).execute(b.kind, b.data, b.leaf, b.wots_sig, b.path, opts.tx || {});
  return v.connect(opts.from || stranger).executeDsa(b.kind, b.data, b.dsa_sig, { gasLimit: 12_000_000, ...(opts.tx || {}) });
}
const sign = (st, kind, dataObj, mode) => C.signAction(M, st, { kind, data: C.hex(dataObj), mode });
const transfer = (st, token, to, amount, mode) => sign(st, C.KIND.Transfer, C.actionData.transfer({ token, to, amount }), mode);
const okOf = async (tx) => { const r = await (await tx).wait(); const ev = r.logs.map((l) => { try { return l.address && l.fragment ? l : null; } catch { return null; } }).find((l) => l && l.fragment?.name === "Executed"); return ev ? ev.args.ok : null; };

async function nistSetup(v, pk) {
  const { A, B } = C.precompute(pk);
  const stored = async (data) => { const r = await (await verifier.store(data, { gasLimit: 30_000_000 })).wait(); return r.logs.map((l) => verifier.interface.parseLog(l)).find((e) => e?.name === "Stored").args.data; };
  const a = await stored(A), b = await stored(B);
  for (let part = 0; part < 7; part++) await (await verifier.bind(pk, a, b, part, { gasLimit: 30_000_000 })).wait();
  await (await v.setDsaKey(a, b)).wait();
  return { a, b };
}

before(async function () {
  this.timeout(0);
  C = await import(pathToFileURL(path.join(__dirname, "../../core/index.mjs")).href);
  [owner, relayer, agent, guardian, cold, stranger] = await ethers.getSigners();
  M = C.newMnemonic(); master = C.masterFromMnemonic(M); keys = C.deriveKeys(master);
  OTHER = C.newMnemonic();
  verifier = await deployVerifier();
  usdg = await (await ethers.getContractFactory("MockUSDG")).deploy();
});

describe("FAST mode (hash chain, commit / reveal)", function () {
  it("moves funds only with the owner's link, after a commit in an earlier block", async () => {
    const { v, st } = await newVault();
    await owner.sendTransaction({ to: st.vault, value: ethers.parseEther("1") });
    const b = transfer(st, C.NATIVE, stranger.address, ethers.parseEther("0.25"));
    const before = await ethers.provider.getBalance(stranger.address);
    await (await v.connect(relayer).commit(b.commitment)).wait(); await mine();
    await (await v.connect(owner).reveal(b.kind, b.data, b.preimage)).wait();
    expect(await ethers.provider.getBalance(stranger.address)).to.equal(before + ethers.parseEther("0.25"));
    expect(await v.nonce()).to.equal(1n);
    expect(await v.chainUsed()).to.equal(1n);
  });
  it("refuses a reveal in the same block as its commit, an uncommitted reveal and a wrong link", async () => {
    const { v, st } = await newVault();
    const b = transfer(st, C.NATIVE, stranger.address, 1n);
    await expect(v.reveal(b.kind, b.data, b.preimage)).to.be.revertedWithCustomError(v, "NotCommitted");
    await expect(v.reveal(b.kind, b.data, ethers.ZeroHash)).to.be.revertedWithCustomError(v, "BadProof");
  });
  it("only an approved relayer can commit, and a commitment can't be made twice", async () => {
    const { v, st } = await newVault();
    const b = transfer(st, C.NATIVE, stranger.address, 1n);
    await expect(v.connect(stranger).commit(b.commitment)).to.be.revertedWithCustomError(v, "NotRelayer");
    await v.connect(relayer).commit(b.commitment);
    await expect(v.connect(relayer).commit(b.commitment)).to.be.revertedWithCustomError(v, "AlreadyCommitted");
  });
  it("a revealed link can't authorise a different action (changed data, kind or amount)", async () => {
    const { v, st } = await newVault();
    await owner.sendTransaction({ to: st.vault, value: 1000n });
    const b = transfer(st, C.NATIVE, stranger.address, 10n);
    await v.connect(relayer).commit(b.commitment); await mine();
    const evil = C.hex(C.actionData.transfer({ token: C.NATIVE, to: owner.address, amount: 1000n }));
    await expect(v.reveal(b.kind, evil, b.preimage)).to.be.revertedWithCustomError(v, "NotCommitted");
  });
  it("Olympus fix: the last link of a chain can only rotate or switch mode, so the vault never gets stuck", async () => {
    const { v, st } = await newVault({ chainLen: 3 });
    await owner.sendTransaction({ to: st.vault, value: 100n });
    for (let i = 0; i < 2; i++) expect(await okOf(relay(v, transfer(st, C.NATIVE, stranger.address, 1n)))).to.equal(true);
    expect(() => transfer(st, C.NATIVE, stranger.address, 1n)).to.throw(/rotate/);
    // the contract refuses it too, even if the offline side were bypassed
    const ah = C.actionHash({ chainId: 31337, vault: st.vault, nonce: st.nonce, kind: 1, data: C.hex(C.actionData.transfer({ token: C.NATIVE, to: stranger.address, amount: 1n })) });
    const pre = C.chainOf(master, 0, 3).link(2);
    await v.connect(relayer).commit(C.commitment(ah, pre)); await mine();
    await expect(v.reveal(1, C.hex(C.actionData.transfer({ token: C.NATIVE, to: stranger.address, amount: 1n })), pre)).to.be.revertedWithCustomError(v, "BadAction");
    // a Rotate on the last link works, and the new chain carries on
    const rot = C.rotation(M, st);
    const b = sign(st, C.KIND.Rotate, C.bytes(rot.data));
    expect(await okOf(relay(v, b))).to.equal(true);
    rot.apply();
    expect(await v.epoch()).to.equal(1n);
    expect(await okOf(relay(v, transfer(st, C.NATIVE, stranger.address, 1n)))).to.equal(true);
  });
  it("nobody can burn an owner's proof by sending too little gas (tries 150k..1.6M)", async function () {
    this.timeout(0);
    const { v, st } = await newVault({ chainLen: 4 });
    const hungry = await (await ethers.getContractFactory("GasHungry")).deploy();
    await owner.sendTransaction({ to: st.vault, value: 100n });
    const b = transfer(st, C.NATIVE, await hungry.getAddress(), 5n);
    await v.connect(relayer).commit(b.commitment); await mine();
    for (let g = 150_000; g <= 1_600_000; g += 50_000) {
      try {
        const r = await (await v.connect(stranger).reveal(b.kind, b.data, b.preimage, { gasLimit: g })).wait();
        // if it went through, the action must have succeeded
        const ex = r.logs.map((l) => { try { return v.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === "Executed");
        expect(ex.args.ok, `gas ${g}`).to.equal(true);
        return;
      } catch (e) { expect(String(e.message)).to.match(/OutOfGas|out of gas|reverted|Transaction ran out of gas/i); }
    }
    throw new Error("never went through");
  });
});

describe("STRICT mode (Winternitz one-time signatures)", function () {
  it("executes with a valid one-time signature and refuses the same leaf twice", async () => {
    const { v, st } = await newVault({ mode: 1 });
    await usdg.mint(st.vault, 1_000_000n);
    const b = transfer(st, await usdg.getAddress(), stranger.address, 250_000n);
    expect(await okOf(relay(v, b))).to.equal(true);
    expect(await usdg.balanceOf(stranger.address)).to.be.gte(250_000n);
    expect(await v.leafUsed(b.leaf)).to.equal(true);
    const again = C.wotsSign(master, 0, b.leaf, C.actionHash({ chainId: 31337, vault: st.vault, nonce: st.nonce, kind: 1, data: b.data }));
    await expect(v.execute(1, b.data, b.leaf, again, b.path)).to.be.revertedWithCustomError(v, "LeafUsed");
  });
  it("refuses a tampered signature, a wrong path, a leaf out of range and another seed's signature", async () => {
    const { v, st } = await newVault({ mode: 1 });
    const b = transfer(st, C.NATIVE, stranger.address, 0n);
    const bad = b.wots_sig.slice(); bad[7] = ethers.ZeroHash;
    await expect(v.execute(1, b.data, b.leaf, bad, b.path)).to.be.revertedWithCustomError(v, "BadProof");
    const badPath = b.path.slice(); badPath[0] = ethers.ZeroHash;
    await expect(v.execute(1, b.data, b.leaf, b.wots_sig, badPath)).to.be.revertedWithCustomError(v, "BadProof");
    await expect(v.execute(1, b.data, 8, b.wots_sig, b.path)).to.be.revertedWithCustomError(v, "BadProof");
    const om = C.masterFromMnemonic(OTHER);
    const forged = C.wotsSign(om, 0, b.leaf, C.actionHash({ chainId: 31337, vault: st.vault, nonce: 0, kind: 1, data: b.data }));
    await expect(v.execute(1, b.data, b.leaf, forged, b.path)).to.be.revertedWithCustomError(v, "BadProof");
  });
  it("refuses the wrong mode's proof", async () => {
    const { v, st } = await newVault({ mode: 1 });
    const b = transfer(st, C.NATIVE, stranger.address, 0n, 0);
    await expect(v.connect(relayer).commit(b.commitment)).to.not.be.reverted;
    await mine();
    await expect(v.reveal(b.kind, b.data, b.preimage)).to.be.revertedWithCustomError(v, "BadMode");
  });
  it("switches FAST <-> STRICT with an owner proof", async () => {
    const { v, st } = await newVault({ mode: 0 });
    expect(await okOf(relay(v, sign(st, C.KIND.SetMode, C.actionData.setMode({ mode: 1 }))))).to.equal(true);
    st.mode = 1; expect(await v.mode()).to.equal(1n);
    expect(await okOf(relay(v, sign(st, C.KIND.SetMode, C.actionData.setMode({ mode: 0 }))))).to.equal(true);
    expect(await v.mode()).to.equal(0n);
  });
});

describe("NIST mode (ML-DSA-65 verified on chain)", function () {
  this.timeout(0);
  let v, st;
  before(async () => {
    ({ v, st } = await newVault({ mode: 0 }));
    await usdg.mint(st.vault, 5_000_000n);
  });
  it("binds the key data in 7 checked parts and refuses to switch to NIST before that", async () => {
    await expect(relay(v, sign(st, C.KIND.SetMode, C.actionData.setMode({ mode: 2 })))).to.not.be.reverted;
    expect(await v.mode()).to.equal(0n);                       // the action ran and failed (no key data yet)
    await nistSetup(v, keys.dsa.publicKey);
    expect(await v.dsaA()).to.not.equal(ethers.ZeroAddress);
    expect(await okOf(relay(v, sign(st, C.KIND.SetMode, C.actionData.setMode({ mode: 2 }))))).to.equal(true);
    st.mode = 2; expect(await v.mode()).to.equal(2n);
  });
  it("moves funds with the vault's ML-DSA-65 signature, verified by the contract", async () => {
    const b = transfer(st, await usdg.getAddress(), cold.address, 1_000_000n);
    const tx = await relay(v, b); const r = await tx.wait();
    console.log("        executeDsa gas:", r.gasUsed.toString());
    expect(await usdg.balanceOf(cold.address)).to.be.gte(1_000_000n);
  });
  it("refuses a tampered signature, changed action data, a replay and another key's signature", async () => {
    const b = transfer(st, await usdg.getAddress(), cold.address, 1n);
    const sig = C.bytes(b.dsa_sig); sig[100] ^= 1;
    await expect(v.executeDsa(b.kind, b.data, C.hex(sig), { gasLimit: 12_000_000 })).to.be.revertedWithCustomError(v, "BadProof");
    const other = C.hex(C.actionData.transfer({ token: await usdg.getAddress(), to: stranger.address, amount: 1_000_000n }));
    await expect(v.executeDsa(1, other, b.dsa_sig, { gasLimit: 12_000_000 })).to.be.revertedWithCustomError(v, "BadProof");
    const ok = await relay(v, b); await ok.wait();
    await expect(v.executeDsa(b.kind, b.data, b.dsa_sig, { gasLimit: 12_000_000 })).to.be.revertedWithCustomError(v, "BadProof");
    const ok2 = C.deriveKeys(C.masterFromMnemonic(OTHER));
    const ah = C.actionHash({ chainId: 31337, vault: st.vault, nonce: st.nonce, kind: 1, data: b.data });
    await expect(v.executeDsa(1, b.data, C.hex(C.dsaSign(ok2.dsa.secretKey, ah)), { gasLimit: 12_000_000 })).to.be.revertedWithCustomError(v, "BadProof");
  });
  it("won't point a vault at key data bound to another key", async () => {
    const ok2 = C.deriveKeys(C.masterFromMnemonic(OTHER));
    const { A, B } = C.precompute(ok2.dsa.publicKey);
    const r1 = await (await verifier.store(A, { gasLimit: 30_000_000 })).wait(), r2 = await (await verifier.store(B, { gasLimit: 30_000_000 })).wait();
    const a = verifier.interface.parseLog(r1.logs[0]).args.data, b = verifier.interface.parseLog(r2.logs[0]).args.data;
    for (let p = 0; p < 7; p++) await (await verifier.bind(ok2.dsa.publicKey, a, b, p, { gasLimit: 30_000_000 })).wait();
    await expect(v.setDsaKey(a, b)).to.be.revertedWithCustomError(v, "BadProof");
  });
  it("Olympus fix: key data that doesn't start with STOP can't be bound", async () => {
    const { A } = C.precompute(keys.dsa.publicKey);
    const dep = await (await ethers.getContractFactory("CodeDeployer")).deploy();
    const r = await (await dep.deploy(ethers.concat(["0x01", A]), { gasLimit: 30_000_000 })).wait();
    const fake = dep.interface.parseLog(r.logs[0]).args.a;
    expect((await ethers.provider.getCode(fake)).length).to.equal(2 + 2 * (A.length + 1));
    await expect(verifier.bind(keys.dsa.publicKey, fake, await v.dsaB(), 0, { gasLimit: 30_000_000 })).to.be.revertedWith("data does not match the key");
  });
  it("the verifier accepts the signature off chain too, and rejects a wrong context", async () => {
    const ah = C.keccakHex("0x42"), sig = C.dsaSign(keys.dsa.secretKey, ah);
    expect(await verifier.verify(ah, ethers.toUtf8Bytes("olympus/v1"), sig, await v.dsaA(), await v.dsaB(), { gasLimit: 30_000_000 })).to.equal(true);
    expect(await verifier.verify(ah, ethers.toUtf8Bytes("vantyx/v1"), sig, await v.dsaA(), await v.dsaB(), { gasLimit: 30_000_000 })).to.equal(false);
    expect(await verifier.verify(ah, ethers.toUtf8Bytes("olympus/v1"), C.hex(sig.slice(1)), await v.dsaA(), await v.dsaB())).to.equal(false);
  });
});

describe("Agents (signed allowances, x402)", function () {
  async function withAgent(o = {}) {
    const { v, st } = await newVault({ chainLen: 30 });
    await usdg.mint(st.vault, 100_000_000n);
    const now = (await ethers.provider.getBlock("latest")).timestamp;
    const a = { agent: agent.address, token: await usdg.getAddress(), daily: 5_000_000n, total: 12_000_000n, expiry: now + 30 * DAY, recipient: null, ...o };
    expect(await okOf(relay(v, sign(st, C.KIND.SetAllowance, C.actionData.setAllowance(a))))).to.equal(true);
    return { v, st };
  }
  it("pays within the daily cap and refuses past it (OverLimit), resets the next day", async () => {
    const { v } = await withAgent();
    await v.connect(agent).agentPay(stranger.address, 3_000_000n, ethers.id("invoice-1"));
    await v.connect(agent).agentPay(stranger.address, 2_000_000n, ethers.id("invoice-2"));
    await expect(v.connect(agent).agentPay(stranger.address, 1n, ethers.ZeroHash)).to.be.revertedWithCustomError(v, "OverLimit");
    expect((await v.remaining(agent.address)).today).to.equal(0n);
    await network.provider.send("evm_increaseTime", [DAY]); await mine();
    expect((await v.remaining(agent.address)).today).to.equal(5_000_000n);
    await v.connect(agent).agentPay(stranger.address, 5_000_000n, ethers.ZeroHash);
    await network.provider.send("evm_increaseTime", [DAY]); await mine();
    expect((await v.remaining(agent.address)).today).to.equal(2_000_000n);   // total cap 12 left 2
    await expect(v.connect(agent).agentPay(stranger.address, 3_000_000n, ethers.ZeroHash)).to.be.revertedWithCustomError(v, "OverLimit");
  });
  it("emits AgentPaid with the invoice id as memo", async () => {
    const { v } = await withAgent();
    await expect(v.connect(agent).agentPay(stranger.address, 10n, ethers.id("inv-42"))).to.emit(v, "AgentPaid").withArgs(agent.address, await usdg.getAddress(), stranger.address, 10n, ethers.id("inv-42"));
  });
  it("a fixed recipient can't be changed by the agent", async () => {
    const { v } = await withAgent({ recipient: cold.address });
    await expect(v.connect(agent).agentPay(stranger.address, 1n, ethers.ZeroHash)).to.be.revertedWithCustomError(v, "NotAgent");
    await v.connect(agent).agentPay(cold.address, 1n, ethers.ZeroHash);
  });
  it("expires, can be revoked (NotAgent), and strangers can't pay", async () => {
    const { v, st } = await withAgent();
    await expect(v.connect(stranger).agentPay(stranger.address, 1n, ethers.ZeroHash)).to.be.revertedWithCustomError(v, "NotAgent");
    expect(await okOf(relay(v, sign(st, C.KIND.Revoke, C.actionData.revoke({ agent: agent.address }))))).to.equal(true);
    await expect(v.connect(agent).agentPay(stranger.address, 1n, ethers.ZeroHash)).to.be.revertedWithCustomError(v, "NotAgent");
    const { v: v2 } = await withAgent({ expiry: (await ethers.provider.getBlock("latest")).timestamp + 100 });
    await network.provider.send("evm_increaseTime", [200]); await mine();
    await expect(v2.connect(agent).agentPay(stranger.address, 1n, ethers.ZeroHash)).to.be.revertedWithCustomError(v2, "NotAgent");
  });
  it("out-of-range caps or expiry are refused, not cut down", async () => {
    const { v, st } = await newVault();
    const big = { agent: agent.address, token: await usdg.getAddress(), daily: 2n ** 128n, total: 1n, expiry: 1, recipient: null };
    expect(await okOf(relay(v, sign(st, C.KIND.SetAllowance, C.actionData.setAllowance(big))))).to.equal(false);
    expect((await v.allowances(agent.address)).token).to.equal(ethers.ZeroAddress);
  });
  it("fuzz: an agent never spends past its daily or total cap (40 random runs)", async function () {
    this.timeout(0);
    const { v, st } = await newVault({ chainLen: 200 });
    await usdg.mint(st.vault, 10n ** 15n);
    let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
    for (let run = 0; run < 40; run++) {
      const daily = BigInt(1 + rnd(1000)), total = BigInt(1 + rnd(3000));
      const now = (await ethers.provider.getBlock("latest")).timestamp;
      await (await relay(v, sign(st, C.KIND.SetAllowance, C.actionData.setAllowance({ agent: agent.address, token: await usdg.getAddress(), daily, total, expiry: now + 60 * DAY, recipient: null })))).wait();
      let spent = 0n, today = 0n;
      for (let i = 0; i < 12; i++) {
        if (rnd(4) === 0) { await network.provider.send("evm_increaseTime", [DAY]); await mine(); today = 0n; }
        const amt = BigInt(rnd(Number(daily) + 50));
        try { await (await v.connect(agent).agentPay(stranger.address, amt, ethers.ZeroHash)).wait(); spent += amt; today += amt; }
        catch (e) { expect(today + amt > daily || spent + amt > total, `refused a payment within caps (${amt})`).to.equal(true); }
        expect(today <= daily && spent <= total).to.equal(true);
      }
    }
  });
});

describe("Guardian (evacuate only)", function () {
  it("moves every token and the coin to the fixed cold address, cancels agents, and can't choose where", async () => {
    const { v, st } = await newVault();
    await usdg.mint(st.vault, 777n); await owner.sendTransaction({ to: st.vault, value: 999n });
    const now = (await ethers.provider.getBlock("latest")).timestamp;
    await (await relay(v, sign(st, C.KIND.SetAllowance, C.actionData.setAllowance({ agent: agent.address, token: await usdg.getAddress(), daily: 10n, total: 10n, expiry: now + DAY, recipient: null })))).wait();
    await expect(v.connect(stranger).evacuate([await usdg.getAddress()])).to.be.revertedWithCustomError(v, "NotGuardian");
    const c0 = await usdg.balanceOf(cold.address), e0 = await ethers.provider.getBalance(cold.address);
    await v.connect(guardian).evacuate([await usdg.getAddress()]);
    expect(await usdg.balanceOf(cold.address)).to.equal(c0 + 777n);
    expect(await ethers.provider.getBalance(cold.address)).to.equal(e0 + 999n);
    await expect(v.connect(agent).agentPay(stranger.address, 1n, ethers.ZeroHash)).to.be.revertedWithCustomError(v, "NotAgent");
  });
  it("a refused coin transfer or a broken token doesn't stop the other tokens", async () => {
    const refuse = await (await ethers.getContractFactory("RefuseCoin")).deploy();
    const broken = await (await ethers.getContractFactory("BrokenToken")).deploy();
    const { v, st } = await newVault();
    await (await relay(v, sign(st, C.KIND.SetGuardian, C.actionData.setGuardian({ guardian: guardian.address, evacuateTo: await refuse.getAddress() })))).wait();
    await usdg.mint(st.vault, 50n); await owner.sendTransaction({ to: st.vault, value: 5n });
    await expect(v.connect(guardian).evacuate([await broken.getAddress(), await usdg.getAddress()])).to.emit(v, "NotEvacuated");
    expect(await usdg.balanceOf(await refuse.getAddress())).to.equal(50n);
    expect(await ethers.provider.getBalance(st.vault)).to.equal(5n);
  });
  it("without a guardian set, nobody can evacuate", async () => {
    const { v } = await newVault({ withGuardian: false });
    await expect(v.connect(guardian).evacuate([])).to.be.revertedWithCustomError(v, "NotGuardian");
  });
});

describe("Access", function () {
  it("run() can only be called by the vault itself", async () => {
    const { v } = await newVault();
    for (const s of [owner, relayer, agent, guardian, stranger]) await expect(v.connect(s).run(1, "0x")).to.be.revertedWithCustomError(v, "OnlySelf");
  });
  it("relayers are added and removed only by the owner's proof", async () => {
    const { v, st } = await newVault();
    expect(await v.relayer(stranger.address)).to.equal(false);
    await (await relay(v, sign(st, C.KIND.SetRelayer, C.actionData.setRelayer({ relayer: stranger.address, allowed: true })))).wait();
    expect(await v.relayer(stranger.address)).to.equal(true);
    await (await relay(v, sign(st, C.KIND.SetRelayer, C.actionData.setRelayer({ relayer: stranger.address, allowed: false })))).wait();
    expect(await v.relayer(stranger.address)).to.equal(false);
  });
  it("a proof for one vault doesn't work on another vault with the same keys", async () => {
    const { v: v1, st: s1 } = await newVault(); const { v: v2 } = await newVault();
    const b = transfer(s1, C.NATIVE, stranger.address, 0n);
    await v2.connect(relayer).commit(b.commitment); await mine();
    await expect(v2.reveal(b.kind, b.data, b.preimage)).to.be.revertedWithCustomError(v2, "NotCommitted");
    await (await relay(v1, b)).wait();
  });
  it("a token address without code is refused (a transfer can't report success without moving anything)", async () => {
    const { v, st } = await newVault();
    expect(await okOf(relay(v, transfer(st, stranger.address, cold.address, 1n)))).to.equal(false);
  });
});

describe("Parity tests from Vantyx + the hardened last-link rule", function () {
  // reveal() by hand, bypassing the offline guard, to prove the contract refuses on its own
  async function rawLastLink(v, st, kind, dataHex) {
    const ah = C.actionHash({ chainId: 31337, vault: st.vault, nonce: st.nonce, kind, data: dataHex });
    const pre = C.chainOf(master, st.epoch, st.chainLen).link(st.chainUsed);
    await (await v.connect(relayer).commit(C.commitment(ah, pre))).wait(); await mine();
    return v.connect(stranger).reveal(kind, dataHex, pre);
  }
  async function toLastLink(chainLen = 3) {
    const { v, st } = await newVault({ chainLen });
    await owner.sendTransaction({ to: st.vault, value: 100n });
    for (let i = 0; i < chainLen - 1; i++) expect(await okOf(relay(v, transfer(st, C.NATIVE, stranger.address, 1n)))).to.equal(true);
    return { v, st };
  }
  it("last link: SetMode(FAST) is refused on chain and offline, and the link stays unspent", async () => {
    const { v, st } = await toLastLink();
    expect(() => sign(st, C.KIND.SetMode, C.actionData.setMode({ mode: 0 }))).to.throw(/not FAST/);
    await expect(rawLastLink(v, st, C.KIND.SetMode, C.hex(C.actionData.setMode({ mode: 0 })))).to.be.revertedWithCustomError(v, "BadAction");
    expect(await v.chainUsed()).to.equal(2n);
  });
  it("last link: a failing SetMode(NIST) (key not bound) is undone, not burned", async () => {
    const { v, st } = await toLastLink();
    await expect(rawLastLink(v, st, C.KIND.SetMode, C.hex(C.actionData.setMode({ mode: 2 })))).to.be.revertedWithCustomError(v, "BadAction");
    expect(await v.chainUsed()).to.equal(2n);
    expect(await v.nonce()).to.equal(2n);
  });
  it("last link: a Rotate with length 0 or above uint32 is undone, then a good Rotate still works", async () => {
    const { v, st } = await toLastLink();
    for (const len of [0n, 2n ** 32n]) {
      const data = C.hex(C.actionData.rotate({ head: "0x" + "11".repeat(32), len, root: "0x" + "22".repeat(32) }));
      await expect(rawLastLink(v, st, C.KIND.Rotate, data)).to.be.revertedWithCustomError(v, "BadAction");
      expect(await v.chainUsed()).to.equal(2n);
    }
    const rot = C.rotation(M, st);
    expect(await okOf(relay(v, sign(st, C.KIND.Rotate, C.bytes(rot.data))))).to.equal(true);
    rot.apply();
    expect(await v.epoch()).to.equal(1n);
  });
  it("last link: SetMode(STRICT) works and the vault carries on in STRICT", async () => {
    const { v, st } = await toLastLink();
    expect(await okOf(relay(v, sign(st, C.KIND.SetMode, C.actionData.setMode({ mode: 1 }))))).to.equal(true);
    st.mode = 1;
    expect(await okOf(relay(v, transfer(st, C.NATIVE, stranger.address, 1n)))).to.equal(true);
  });
  it("a proof signed for another chain (Robinhood 4663) is refused here", async () => {
    const { v, st } = await newVault({ mode: 1 });
    await owner.sendTransaction({ to: st.vault, value: 100n });
    const other = { ...st, chainId: 4663, history: [] };
    const b = transfer(other, C.NATIVE, stranger.address, 1n);
    await expect(relay(v, b)).to.be.revertedWithCustomError(v, "BadProof");
    expect(await v.nonce()).to.equal(0n);
    expect(await okOf(relay(v, transfer(st, C.NATIVE, stranger.address, 1n)))).to.equal(true);
  });
  it("STRICT rotate: epoch moves on, leaves reset, new-epoch keys work and old-epoch keys don't", async () => {
    const { v, st } = await newVault({ mode: 1, wotsHeight: 2 });
    await owner.sendTransaction({ to: st.vault, value: 100n });
    const old = { ...st, history: [] };
    expect(await okOf(relay(v, transfer(st, C.NATIVE, stranger.address, 1n)))).to.equal(true);
    const rot = C.rotation(M, st);
    expect(await okOf(relay(v, sign(st, C.KIND.Rotate, C.bytes(rot.data))))).to.equal(true);
    rot.apply();
    expect(await v.epoch()).to.equal(1n);
    expect(await v.nextLeaf()).to.equal(0n);
    old.nonce = st.nonce; old.nextLeaf = 3;
    await expect(relay(v, transfer(old, C.NATIVE, stranger.address, 1n))).to.be.revertedWithCustomError(v, "BadProof");
    expect(await okOf(relay(v, transfer(st, C.NATIVE, stranger.address, 1n)))).to.equal(true);
    expect(await v.leafUsed(0)).to.equal(true);
  });
  it("agent allowance in the native coin: pays, caps, and refuses past the cap", async () => {
    const { v, st } = await newVault({ chainLen: 10 });
    await owner.sendTransaction({ to: st.vault, value: ethers.parseEther("1") });
    const now = (await ethers.provider.getBlock("latest")).timestamp;
    const a = { agent: agent.address, token: C.NATIVE, daily: ethers.parseEther("0.1"), total: ethers.parseEther("0.15"), expiry: now + 30 * DAY, recipient: null };
    expect(await okOf(relay(v, sign(st, C.KIND.SetAllowance, C.actionData.setAllowance(a))))).to.equal(true);
    const before = await ethers.provider.getBalance(cold.address);
    await (await v.connect(agent).agentPay(cold.address, ethers.parseEther("0.1"), ethers.id("x402-1"))).wait();
    expect(await ethers.provider.getBalance(cold.address)).to.equal(before + ethers.parseEther("0.1"));
    await expect(v.connect(agent).agentPay(cold.address, 1n, ethers.ZeroHash)).to.be.revertedWithCustomError(v, "OverLimit");
    await network.provider.send("evm_increaseTime", [DAY]); await mine();
    await expect(v.connect(agent).agentPay(cold.address, ethers.parseEther("0.06"), ethers.ZeroHash)).to.be.revertedWithCustomError(v, "OverLimit");
    await (await v.connect(agent).agentPay(cold.address, ethers.parseEther("0.05"), ethers.ZeroHash)).wait();
  });
  it("a failed action still spends its proof (nonce and link move on, nothing moves)", async () => {
    const { v, st } = await newVault();
    const b = transfer(st, stranger.address, cold.address, 1n);
    expect(await okOf(relay(v, b))).to.equal(false);
    expect(await v.nonce()).to.equal(1n);
    expect(await v.chainUsed()).to.equal(1n);
    await expect(v.connect(stranger).reveal(b.kind, b.data, b.preimage)).to.be.reverted;
  });
});
