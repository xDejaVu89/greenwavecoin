/**
 * LEGACY_GWC: targets the retired GreenWaveCoin deployment.
 * Addresses here are not FolkCompute (FLKC) contracts.
 * Do not run this against mainnet or testnet as part of a FolkCompute launch.
 */
import { ethers } from "hardhat";
import fs from "fs";
import path from "path";

async function main() {
  console.log("Deploying RewardEscrowV2 to Amoy testnet...\n");

  const [deployer] = await ethers.getSigners();
  console.log("Deploying with account:", deployer.address);

  // Polygon Mainnet LEGACY_GWC token address
  const legacyGwcTokenAddress = "0x7709cD433dCCf28467d2c9084f4d4db89f3E87B2";
  console.log("Using LEGACY_GWC Token at:", legacyGwcTokenAddress);

  console.log("Deploying RewardEscrowV2 (non-upgradeable)...");
  const RewardEscrow = await ethers.getContractFactory("RewardEscrowV2");
  const escrow = await RewardEscrow.deploy(legacyGwcTokenAddress);
  
  await escrow.waitForDeployment();
  const escrowAddress = await escrow.getAddress();

  console.log(" RewardEscrowV2 deployed at:", escrowAddress);

  // Read the retired record, but do not rewrite legacy/gwc.
  const legacyRecord = path.join(__dirname, "../legacy/gwc/deployments/polygon-mainnet.json");
  const outFile = path.join(__dirname, "../deployments/polygon-mainnet.json");
  let mainnetDeployment: any = {};
  if (fs.existsSync(legacyRecord)) {
    mainnetDeployment = JSON.parse(fs.readFileSync(legacyRecord, "utf-8"));
  }
  mainnetDeployment.rewardEscrow = escrowAddress;
  mainnetDeployment.rewardEscrowDeployedAt = new Date().toISOString();
  mainnetDeployment._note = "LEGACY_GWC token. This file is not a FolkCompute deployment.";
  fs.writeFileSync(outFile, JSON.stringify(mainnetDeployment, null, 2));
  console.log(" Deployment info saved to deployments/polygon-mainnet.json (legacy record not modified)");

  console.log("\n📋 Next steps:");
  console.log("1. Add to coordinator .env:  ESCROW_ADDRESS=" + escrowAddress);
  console.log("2. Fund escrow: PRIVATE_KEY='...' npx hardhat run scripts/fund-escrow.ts --network polygon");
  console.log("3. Verify: npx hardhat verify --network polygon " + escrowAddress + " " + legacyGwcTokenAddress);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
