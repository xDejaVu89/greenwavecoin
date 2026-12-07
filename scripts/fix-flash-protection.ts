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

  // Correct ABI - note parameter order: (bool enabled, uint256 maxTransfersPerBlock, uint256 maxTransferAmount)
  const legacyGwcAbi = [
    "function balanceOf(address) view returns (uint256)",
    "function flashProtectionEnabled() view returns (bool)",
    "function maxTransferAmount() view returns (uint256)",
    "function maxTransfersPerBlock() view returns (uint256)",
    "function configureFlashLoanProtection(bool enabled, uint256 maxTransfersPerBlock, uint256 maxTransferAmount)",
  ];

  const legacyGwc = new ethers.Contract(legacyGwcAddress, legacyGwcAbi, deployer);

  // Current state
  const flashEnabled = await legacyGwc.flashProtectionEnabled();
  const maxAmount = await legacyGwc.maxTransferAmount();
  const maxPerBlock = await legacyGwc.maxTransfersPerBlock();
  console.log(`\nCurrent state:`);
  console.log(`  flashProtectionEnabled: ${flashEnabled}`);
  console.log(`  maxTransfersPerBlock: ${maxPerBlock}`);
  console.log(`  maxTransferAmount: ${ethers.formatEther(maxAmount)} LEGACY_GWC`);

  // Fix: set correct values
  // maxTransfersPerBlock = 5 (anti flash loan)
  // maxTransferAmount = 210,000 LEGACY_GWC (1% of supply, allows normal trading and LP seeding)
  console.log(`\nFixing flash protection parameters...`);
  console.log(`  Setting maxTransfersPerBlock = 5`);
  console.log(`  Setting maxTransferAmount = 210,000 LEGACY_GWC`);

  const tx = await legacyGwc.configureFlashLoanProtection(
    true,                           // enabled
    5,                              // maxTransfersPerBlock
    ethers.parseEther("210000")     // maxTransferAmount = 210,000 LEGACY_GWC
  );
  await tx.wait();
  console.log(`✅ Fixed. Tx: ${tx.hash}`);

  // Verify
  const newFlash = await legacyGwc.flashProtectionEnabled();
  const newMax = await legacyGwc.maxTransferAmount();
  const newPerBlock = await legacyGwc.maxTransfersPerBlock();
  console.log(`\nVerified state:`);
  console.log(`  flashProtectionEnabled: ${newFlash}`);
  console.log(`  maxTransfersPerBlock: ${newPerBlock}`);
  console.log(`  maxTransferAmount: ${ethers.formatEther(newMax)} LEGACY_GWC`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
