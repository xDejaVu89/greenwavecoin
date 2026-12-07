/**
 * LEGACY_GWC: targets the retired GreenWaveCoin deployment.
 * Addresses here are not FolkCompute (FLKC) contracts.
 * Do not run this against mainnet or testnet as part of a FolkCompute launch.
 */
import { ethers } from "hardhat";
import * as fs from "fs";
import * as path from "path";

async function main() {
  console.log("🚀 Funding RewardEscrow (with flash protection fix)...\n");

  const deploymentPath = path.join(__dirname, "..", "legacy", "gwc", "deployments", "polygon-mainnet.json");
  const deployment = JSON.parse(fs.readFileSync(deploymentPath, "utf-8"));

  const legacyGwcAddress = deployment.token;
  const escrowAddress = deployment.rewardEscrow;

  console.log(`LEGACY_GWC token: ${legacyGwcAddress}`);
  console.log(`Escrow:    ${escrowAddress}\n`);

  const [deployer] = await ethers.getSigners();
  console.log(`Deployer: ${deployer.address}`);

  const legacyGwcAbi = [
    "function balanceOf(address) view returns (uint256)",
    "function transfer(address to, uint256 amount) returns (bool)",
    "function flashProtectionEnabled() view returns (bool)",
    "function maxTransferAmount() view returns (uint256)",
    "function maxTransfersPerBlock() view returns (uint256)",
    "function configureFlashLoanProtection(bool enabled, uint256 maxAmount, uint256 maxPerBlock)",
    "function owner() view returns (address)",
  ];

  const legacyGwc = new ethers.Contract(legacyGwcAddress, legacyGwcAbi, deployer);

  const balance = await legacyGwc.balanceOf(deployer.address);
  console.log(`FLKC Balance: ${ethers.formatEther(balance)} LEGACY_GWC`);

  const flashEnabled = await legacyGwc.flashProtectionEnabled();
  const maxAmount = await legacyGwc.maxTransferAmount();
  const maxPerBlock = await legacyGwc.maxTransfersPerBlock();
  console.log(`\nFlash Protection: enabled=${flashEnabled}, maxAmount=${ethers.formatEther(maxAmount)}, maxPerBlock=${maxPerBlock}`);

  const transferAmount = ethers.parseEther("5000000");

  // Step 1: Temporarily disable flash protection (or raise the limit)
  if (flashEnabled) {
    console.log("\n⚙️  Temporarily disabling flash protection for the funding transfer...");
    const tx1 = await legacyGwc.configureFlashLoanProtection(false, 0, 0);
    await tx1.wait();
    console.log(`   ✅ Flash protection disabled. Tx: ${tx1.hash}`);
  }

  // Step 2: Transfer LEGACY_GWC to escrow
  console.log(`\n📤 Transferring ${ethers.formatEther(transferAmount)} LEGACY_GWC to escrow...`);
  const tx2 = await legacyGwc.transfer(escrowAddress, transferAmount, { gasLimit: 300000 });
  console.log(`   Transaction: ${tx2.hash}`);
  await tx2.wait();
  console.log(`   ✅ Transfer confirmed!`);

  // Step 3: Re-enable flash protection with sensible limits
  // maxTransferAmount: 210,000 LEGACY_GWC (1% of supply per transfer)
  // maxTransfersPerBlock: 5
  console.log("\n⚙️  Re-enabling flash protection with sensible limits...");
  const tx3 = await legacyGwc.configureFlashLoanProtection(
    true,
    ethers.parseEther("210000"), // 1% of 21M supply
    5
  );
  await tx3.wait();
  console.log(`   ✅ Flash protection re-enabled. Tx: ${tx3.hash}`);

  // Verify
  const escrowBalance = await legacyGwc.balanceOf(escrowAddress);
  const remaining = await legacyGwc.balanceOf(deployer.address);
  console.log(`\n✅ Escrow balance: ${ethers.formatEther(escrowBalance)} LEGACY_GWC`);
  console.log(`💰 Deployer remaining: ${ethers.formatEther(remaining)} LEGACY_GWC`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
