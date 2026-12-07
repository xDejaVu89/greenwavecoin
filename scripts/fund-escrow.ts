/**
 * LEGACY_GWC: targets the retired GreenWaveCoin deployment.
 * Addresses here are not FolkCompute (FLKC) contracts.
 * Do not run this against mainnet or testnet as part of a FolkCompute launch.
 */
import { ethers } from "hardhat";
import * as fs from "fs";
import * as path from "path";

async function main() {
  console.log("🚀 Funding RewardEscrow with LEGACY_GWC tokens...\n");

  // Load Polygon Mainnet deployment info
  const deploymentPath = path.join(__dirname, "..", "legacy", "gwc", "deployments", "polygon-mainnet.json");
  const deployment = JSON.parse(fs.readFileSync(deploymentPath, "utf-8"));

  const legacyGwcAddress = deployment.token;
  const escrowAddress = deployment.rewardEscrow;
  if (!escrowAddress) {
    throw new Error("rewardEscrow not found in polygon-mainnet.json. Run deploy-escrow.ts first.");
  }

  console.log("📝 Contract Addresses:");
  console.log(`   LEGACY_GWC token: ${legacyGwcAddress}`);
  console.log(`   Escrow: ${escrowAddress}\n`);

  // Get deployer wallet
  const [deployer] = await ethers.getSigners();
  console.log(`💰 Deployer: ${deployer.address}`);

  // Connect to LEGACY_GWC token
  const legacyGwc = await ethers.getContractAt("FolkCompute", legacyGwcAddress);

  // Check deployer balance
  const balance = await legacyGwc.balanceOf(deployer.address);
  console.log(`   Balance: ${ethers.formatEther(balance)} LEGACY_GWC\n`);

  // Transfer amount (5,000,000 LEGACY_GWC for compute rewards pool — ~2 years of rewards)
  const transferAmount = ethers.parseEther("5000000");
  
  console.log(`📤 Transferring ${ethers.formatEther(transferAmount)} LEGACY_GWC to escrow...`);
  
  const tx = await legacyGwc.transfer(escrowAddress, transferAmount);
  console.log(`   Transaction: ${tx.hash}`);
  
  await tx.wait();
  console.log("   ✅ Transfer confirmed!\n");

  // Verify escrow balance
  const escrowBalance = await legacyGwc.balanceOf(escrowAddress);
  console.log(`✅ Escrow funded with ${ethers.formatEther(escrowBalance)} LEGACY_GWC`);
  
  // Check deployer remaining balance
  const remainingBalance = await legacyGwc.balanceOf(deployer.address);
  console.log(`💰 Deployer remaining: ${ethers.formatEther(remainingBalance)} LEGACY_GWC`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
