/**
 * LEGACY_GWC: targets the retired GreenWaveCoin deployment.
 * Addresses here are not FolkCompute (FLKC) contracts.
 * Do not run this against mainnet or testnet as part of a FolkCompute launch.
 */
import { ethers } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log(`Deployer: ${deployer.address}`);

  const legacyGwcAddress = "0x7709cD433dCCf28467d2c9084f4d4db89f3E87B2";

  const legacyGwcAbi = [
    "function balanceOf(address) view returns (uint256)",
    "function flashProtectionEnabled() view returns (bool)",
    "function maxTransferAmount() view returns (uint256)",
    "function maxTransfersPerBlock() view returns (uint256)",
    "function configureFlashLoanProtection(bool enabled, uint256 maxAmount, uint256 maxPerBlock)",
  ];

  const legacyGwc = new ethers.Contract(legacyGwcAddress, legacyGwcAbi, deployer);

  const flashEnabled = await legacyGwc.flashProtectionEnabled();
  console.log(`Flash protection currently: ${flashEnabled}`);

  const deployerBalance = await legacyGwc.balanceOf(deployer.address);
  console.log(`Deployer LEGACY_GWC balance: ${ethers.formatEther(deployerBalance)} LEGACY_GWC`);

  const escrowBalance = await legacyGwc.balanceOf("0xB73385634051a14Be22B2973Fc530A122e3548B0");
  console.log(`Escrow LEGACY_GWC balance: ${ethers.formatEther(escrowBalance)} LEGACY_GWC`);

  if (!flashEnabled) {
    console.log("\nRe-enabling flash protection with sensible limits...");
    // maxTransferAmount: 210,000 LEGACY_GWC (1% of 21M supply) — allows normal trading
    // maxTransfersPerBlock: 5 — prevents flash loan attacks
    const tx = await legacyGwc.configureFlashLoanProtection(
      true,
      ethers.parseEther("210000"),
      5
    );
    await tx.wait();
    console.log(`✅ Flash protection re-enabled. Tx: ${tx.hash}`);

    const newMax = await legacyGwc.maxTransferAmount();
    const newPerBlock = await legacyGwc.maxTransfersPerBlock();
    console.log(`   maxTransferAmount: ${ethers.formatEther(newMax)} LEGACY_GWC`);
    console.log(`   maxTransfersPerBlock: ${newPerBlock}`);
  } else {
    console.log("Flash protection is already enabled.");
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
