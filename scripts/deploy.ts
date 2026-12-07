import { ethers } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying FolkCompute with account:", deployer.address);

  const FolkCompute = await ethers.getContractFactory("FolkCompute");
  const token = await FolkCompute.deploy();
  await token.waitForDeployment();

  console.log("FolkCompute deployed to:", await token.getAddress());
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });