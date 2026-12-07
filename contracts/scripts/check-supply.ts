/**
 * LEGACY_GWC: targets the retired GreenWaveCoin deployment.
 * Addresses here are not FolkCompute (FLKC) contracts.
 * Do not run this against mainnet or testnet as part of a FolkCompute launch.
 */
const { ethers } = require("hardhat");

async function main() {
  const legacyGwcAddress = "0x6D938b4C48300A29905FBa272cCdC1207538865f";
  const legacyGwc = await ethers.getContractAt("FolkCompute", legacyGwcAddress);
  
  const supply = await legacyGwc.totalSupply();
  console.log("Current Total Supply:", ethers.formatEther(supply), "(LEGACY_GWC on-chain token, not FLKC)");
  console.log("Raw value:", supply.toString());
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
