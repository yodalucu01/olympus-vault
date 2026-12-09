require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");
module.exports = {
  solidity: { version: "0.8.24", settings: { optimizer: { enabled: true, runs: 200 }, viaIR: false, evmVersion: "cancun" } },
  networks: { hardhat: { chainId: Number(process.env.HARDHAT_CHAIN_ID || 31337), allowUnlimitedContractSize: true, blockGasLimit: 100_000_000, gas: 60_000_000, hardfork: "cancun" } },
  mocha: { timeout: 1200000 },
};
