const { expect } = require("chai");
const { ethers, network } = require("hardhat");
describe("OlympusPlans (USDG, no owner)", function () {
  let p, usdg, payer, treasury, vault;
  beforeEach(async () => {
    [payer, treasury, vault] = await ethers.getSigners();
    usdg = await (await ethers.getContractFactory("MockUSDG")).deploy();
    p = await (await ethers.getContractFactory("OlympusPlans")).deploy(await usdg.getAddress(), treasury.address);
    await usdg.mint(payer.address, 10_000_000_000n);
    await usdg.approve(await p.getAddress(), 10_000_000_000n);
  });
  it("prices are fixed: Pro 19/190, Team 79/790 USDG", async () => {
    expect(await p.price(1, false)).to.equal(19_000_000n); expect(await p.price(1, true)).to.equal(190_000_000n);
    expect(await p.price(2, false)).to.equal(79_000_000n); expect(await p.price(2, true)).to.equal(790_000_000n);
    await expect(p.price(3, false)).to.be.revertedWithCustomError(p, "BadPlan");
  });
  it("pays straight to the treasury and extends the plan; paying again adds time", async () => {
    await p.subscribe(vault.address, 1, false, 2);
    expect(await usdg.balanceOf(treasury.address)).to.equal(38_000_000n);
    const [plan, until] = await p.active(vault.address);
    expect(plan).to.equal(1n);
    await p.subscribe(vault.address, 1, false, 1);
    expect((await p.active(vault.address))[1]).to.equal(until + 30n * 86400n);
  });
  it("Team outranks Pro; a lapsed plan reads as none", async () => {
    await p.subscribe(vault.address, 1, true, 1); await p.subscribe(vault.address, 2, false, 1);
    expect((await p.active(vault.address))[0]).to.equal(2n);
    await network.provider.send("evm_increaseTime", [31 * 86400]); await network.provider.send("evm_mine");
    expect((await p.active(vault.address))[0]).to.equal(1n);
    await network.provider.send("evm_increaseTime", [366 * 86400]); await network.provider.send("evm_mine");
    expect((await p.active(vault.address))[0]).to.equal(0n);
  });
  it("refuses 0 or more than 36 periods, and a payment that didn't go through", async () => {
    await expect(p.subscribe(vault.address, 1, false, 0)).to.be.revertedWithCustomError(p, "BadPeriods");
    await expect(p.subscribe(vault.address, 1, false, 37)).to.be.revertedWithCustomError(p, "BadPeriods");
    await usdg.approve(await p.getAddress(), 0);
    await expect(p.subscribe(vault.address, 1, false, 1)).to.be.revertedWithCustomError(p, "PaymentFailed");
  });
});
