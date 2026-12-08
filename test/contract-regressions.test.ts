import { expect } from "chai";
import { ethers, upgrades } from "hardhat";
import { MerkleTree } from "merkletreejs";
import keccak256 from "keccak256";
async function increaseTime(seconds: number) {
  await ethers.provider.send("evm_increaseTime", [seconds]);
  await ethers.provider.send("evm_mine", []);
}

async function setNextTimestamp(timestamp: bigint) {
  await ethers.provider.send("evm_setNextBlockTimestamp", [Number(timestamp)]);
}

/**
 * These tests describe the corrected behavior. They fail on the previous contracts:
 * batchTransfer skipped fees and the max-transfer limit, the implementation could be
 * initialized, unstake reverted when the reward pool could not pay, fee shares never
 * reached rewardPool, a timelock admin could upgrade immediately, pause had no fast
 * path, and an escrow root with total 0 could be overwritten.
 */
describe("Contract regressions", function () {
  const netOfDefaultFee = (amount: bigint) => amount - (amount * 30n) / 10000n;

  async function deployToken() {
    const [deployer, user1, user2, treasury] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("FolkCompute");
    const token = await upgrades.deployProxy(Factory, [
      "FolkCompute",
      "FLKC",
      deployer.address,
      treasury.address
    ], { initializer: "initialize", kind: "uups" });
    return { deployer, user1, user2, treasury, token };
  }

  describe("FolkCompute", function () {
    it("does not let batchTransfer skip the fee or the max-transfer limit", async function () {
      const { deployer, user1, user2, token } = await deployToken();
      const gross = ethers.parseEther("10");

      await token.batchTransfer([user1.address], [gross]);
      expect(await token.balanceOf(user1.address)).to.equal(netOfDefaultFee(gross));
      expect(await token.balanceOf(user1.address)).to.be.lt(gross);

      await token.configureFlashLoanProtection(true, 1, ethers.parseEther("5"));
      await expect(
        token.connect(user1).batchTransfer([user2.address], [ethers.parseEther("6")])
      ).to.be.revertedWithCustomError(token, "MaxTransferExceeded");
      await expect(
        token.batchTransfer(
          [deployer.address, user2.address],
          [ethers.parseEther("1"), ethers.parseEther("1")]
        )
      ).to.be.revertedWithCustomError(token, "FlashLoanProtectionActive");
    });

    it("rejects initialize on the implementation contract", async function () {
      const [deployer, , , treasury] = await ethers.getSigners();
      const Factory = await ethers.getContractFactory("FolkCompute");
      const implementation = await Factory.deploy();
      await expect(
        implementation.initialize("FolkCompute", "FLKC", deployer.address, treasury.address)
      ).to.be.revertedWith("Initializable: contract is already initialized");
    });

    it("lets the emergency pauser pause immediately and keeps unpause on the owner", async function () {
      const { deployer, user1, user2, token } = await deployToken();
      await token.setEmergencyPauser(user1.address);

      await expect(token.connect(user2).pause()).to.be.revertedWithCustomError(token, "UnauthorizedPause");
      await token.connect(user1).pause();
      expect(await token.paused()).to.equal(true);
      await expect(
        token.transfer(user2.address, 1)
      ).to.be.revertedWithCustomError(token, "EnforcedPause");
      await expect(token.connect(user1).unpause()).to.be.revertedWithCustomError(token, "UnauthorizedOperation");
      await token.connect(deployer).unpause();
      expect(await token.paused()).to.equal(false);
    });

    it("still lets the pauser stop transfers after the timelock is enabled, without waiting", async function () {
      const { deployer, user1, token } = await deployToken();
      const Timelock = await ethers.getContractFactory("FolkComputeTimelock");
      const timelock = await upgrades.deployProxy(Timelock, [
        86400,
        [deployer.address],
        [deployer.address],
        deployer.address
      ], { initializer: "initialize", kind: "uups" });

      await token.setEmergencyPauser(user1.address);
      await token.enableTimelock(timelock.target);
      await token.connect(user1).pause();
      expect(await token.paused()).to.equal(true);
    });
  });

  describe("FolkComputeStaking", function () {
    it("returns principal when there is nothing to pay, and credits stranded fee shares", async function () {
      const { deployer, user1, token } = await deployToken();
      const Staking = await ethers.getContractFactory("FolkComputeStaking");
      const staking = await upgrades.deployProxy(Staking, [
        token.target,
        0,
        0
      ], { initializer: "initialize", kind: "uups" });
      await token.setStakingContract(staking.target);

      const moved = ethers.parseEther("10000");
      await token.transfer(user1.address, moved);
      const fee = (moved * 30n) / 10000n;
      const stakingShare = (fee * 3000n) / 10000n;
      expect(await staking.rewardPool()).to.equal(0);
      await staking.harvestRewards();
      expect(await staking.rewardPool()).to.equal(stakingShare);

      const stakeAmount = ethers.parseEther("100");
      await token.connect(user1).approve(staking.target, stakeAmount);
      await staking.connect(user1).stake(stakeAmount);
      const before = await token.balanceOf(user1.address);
      await staking.connect(user1).unstake(stakeAmount);
      expect(await token.balanceOf(user1.address)).to.equal(before + stakeAmount);
      expect(await staking.totalStaked()).to.equal(0);
    });

    it("does not lock a stake when accrued rewards exceed the pool", async function () {
      const { user1, token } = await deployToken();
      const Staking = await ethers.getContractFactory("FolkComputeStaking");
      const staking = await upgrades.deployProxy(Staking, [
        token.target,
        500,
        1
      ], { initializer: "initialize", kind: "uups" });
      await token.updateFees(0, 0, 0);

      const stakeAmount = ethers.parseEther("1000");
      await token.transfer(user1.address, stakeAmount);
      await token.connect(user1).approve(staking.target, stakeAmount);
      await staking.connect(user1).stake(stakeAmount);
      await increaseTime(30 * 24 * 60 * 60);

      const pending = await staking.pendingRewards(user1.address);
      expect(pending).to.be.gt(0);
      expect(await staking.rewardPool()).to.equal(0);

      const before = await token.balanceOf(user1.address);
      await staking.connect(user1).unstake(stakeAmount);
      expect(await token.balanceOf(user1.address)).to.equal(before + stakeAmount);
      const leftover = (await staking.stakes(user1.address)).accumulatedRewards;
      expect(leftover).to.be.gt(1);

      await token.approve(staking.target, 1);
      await staking.addToRewardPool(1);
      await staking.connect(user1).claimRewards();
      expect(await token.balanceOf(user1.address)).to.equal(before + stakeAmount + 1n);
      expect(await staking.rewardPool()).to.equal(0);
    });
  });

  describe("FolkComputeTimelock", function () {
    it("rejects an immediate upgrade from the admin and accepts one after the delay", async function () {
      const [deployer] = await ethers.getSigners();
      const Timelock = await ethers.getContractFactory("FolkComputeTimelock");
      const delay = 3600;
      const timelock = await upgrades.deployProxy(Timelock, [
        delay,
        [deployer.address],
        [deployer.address],
        deployer.address
      ], { initializer: "initialize", kind: "uups" });

      const adminRole = await timelock.TIMELOCK_ADMIN_ROLE();
      expect(await timelock.hasRole(adminRole, deployer.address)).to.equal(true);

      const nextImpl = await Timelock.deploy();
      await expect(
        timelock.upgradeTo(nextImpl.target)
      ).to.be.revertedWithCustomError(timelock, "DirectUpgradeForbidden");

      const data = timelock.interface.encodeFunctionData("upgradeTo", [nextImpl.target]);
      const salt = ethers.id("timelock-upgrade-regression");
      await timelock.schedule(timelock.target, 0, data, ethers.ZeroHash, salt, delay);
      await increaseTime(delay + 1);
      await timelock.execute(timelock.target, 0, data, ethers.ZeroHash, salt);

      const slot = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
      const raw = await ethers.provider.getStorage(timelock.target, slot);
      expect(ethers.getAddress("0x" + raw.slice(26))).to.equal(nextImpl.target);
      expect(await timelock.getMinDelay()).to.equal(delay);
    });
  });

  describe("RewardEscrowV2", function () {
    function leaf(index: number, account: string, amount: bigint) {
      return Buffer.from(
        ethers.solidityPackedKeccak256(["uint256", "address", "uint256"], [index, account, amount]).slice(2),
        "hex"
      );
    }

    it("rejects a zero total, a second root, and a total the balance cannot cover", async function () {
      const { token } = await deployToken();
      await token.updateFees(0, 0, 0);
      const Escrow = await ethers.getContractFactory("RewardEscrowV2");
      const escrow = await Escrow.deploy(token.target);
      const funded = ethers.parseEther("100");
      await token.transfer(escrow.target, funded);
      const root = ethers.id("root");

      await expect(escrow.setMerkleRoot(1, root, 0)).to.be.revertedWith("total required");
      await expect(escrow.setMerkleRoot(1, root, funded + 1n)).to.be.revertedWith("insufficient funding");
      await escrow.setMerkleRoot(1, root, funded);
      await expect(escrow.setMerkleRoot(1, ethers.id("other"), 1)).to.be.revertedWith("epoch already set");
    });

    it("pays a token whose transfer returns no bool, and holds claims during the dispute window", async function () {
      const [, user, multisig] = await ethers.getSigners();
      const Mock = await ethers.getContractFactory("NoReturnERC20");
      const mock = await Mock.deploy();
      const Escrow = await ethers.getContractFactory("RewardEscrowV2");
      const escrow = await Escrow.deploy(mock.target);
      await escrow.transferOwnership(multisig.address);

      const amount = ethers.parseEther("10");
      await mock.mint(escrow.target, amount);
      const one = leaf(0, user.address, amount);
      const tree = new MerkleTree([one], keccak256, { sortPairs: true });
      await expect(
        escrow.setMerkleRoot(7, tree.getHexRoot(), amount)
      ).to.be.revertedWith("Ownable: caller is not the owner");

      const window = 3600n;
      await escrow.connect(multisig).setDisputeWindow(window);
      await escrow.connect(multisig).setMerkleRoot(7, tree.getHexRoot(), amount);
      const proof = tree.getHexProof(one);
      await expect(
        escrow.claim(7, 0, user.address, amount, proof)
      ).to.be.revertedWith("dispute window");
      await escrow.connect(multisig).voidEpoch(7);
      await expect(
        escrow.claim(7, 0, user.address, amount, proof)
      ).to.be.revertedWith("root not set");

      await escrow.connect(multisig).setMerkleRoot(7, tree.getHexRoot(), amount);
      const opensAt = await escrow.epochClaimableAt(7);
      await setNextTimestamp(opensAt);
      await expect(escrow.connect(multisig).voidEpoch(7)).to.be.revertedWith("window closed");
      await escrow.claim(7, 0, user.address, amount, proof);
      expect(await mock.balanceOf(user.address)).to.equal(amount);
      expect(await escrow.outstanding()).to.equal(0);

      // A declared total smaller than the proven leaf cannot be used to drain the escrow.
      const tooBig = amount * 2n;
      await mock.mint(escrow.target, amount);
      const bigLeaf = leaf(0, user.address, tooBig);
      const bigTree = new MerkleTree([bigLeaf], keccak256, { sortPairs: true });
      await escrow.connect(multisig).setMerkleRoot(8, bigTree.getHexRoot(), amount);
      await setNextTimestamp(await escrow.epochClaimableAt(8));
      await expect(
        escrow.claim(8, 0, user.address, tooBig, bigTree.getHexProof(bigLeaf))
      ).to.be.revertedWith("allocation exceeded");
      expect(await mock.balanceOf(escrow.target)).to.equal(amount);
    });
  });
});
