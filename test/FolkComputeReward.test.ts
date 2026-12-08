import { expect } from "chai";
import { ethers } from "hardhat";
import { MerkleTree } from "merkletreejs";
async function setNextTimestamp(timestamp: bigint) {
  await ethers.provider.send("evm_setNextBlockTimestamp", [Number(timestamp)]);
}

async function mineAt(timestamp: bigint) {
  await setNextTimestamp(timestamp);
  await ethers.provider.send("evm_mine", []);
}

const YEAR = 365n * 24n * 60n * 60n;
const MAX_SUPPLY = ethers.parseEther("21000000");

// Same leaf and tree options as backend/src/services/reward.service.ts.
function hashLeaf(index: number, account: string, amount: bigint): Buffer {
  const encoded = ethers.solidityPacked(["uint256", "address", "uint256"], [index, account, amount]);
  return Buffer.from(ethers.keccak256(encoded).slice(2), "hex");
}

function buildTree(leaves: Buffer[]) {
  return new MerkleTree(
    leaves,
    (data: Buffer) => Buffer.from(ethers.keccak256(data).slice(2), "hex"),
    { sort: true }
  );
}

describe("FolkComputeReward", function () {
  it("starts at zero supply and mints only for the designated minter, up to the schedule and the cap", async function () {
    const [minter, other] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("FolkComputeReward");
    await expect(Token.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(Token, "NotMinter");

    const token = await Token.deploy(minter.address);
    expect(await token.totalSupply()).to.equal(0);
    expect(await token.totalMinted()).to.equal(0);
    expect(await token.minter()).to.equal(minter.address);
    expect(await token.name()).to.equal("FolkCompute");
    expect(await token.symbol()).to.equal("FLKC");
    const functions = token.interface.fragments
      .filter((fragment) => fragment.type === "function")
      .map((fragment) => fragment.type === "function" ? fragment.name : "");
    expect(functions).to.include("mint");
    expect(functions).to.not.include("owner");
    expect(functions).to.not.include("setMinter");

    const start = await token.emissionStart();
    expect(await token.unlockedSupply(start)).to.equal(0);
    expect(await token.unlockedSupply(start - 1n)).to.equal(0);
    expect(await token.unlockedSupply(start + YEAR)).to.equal(MAX_SUPPLY / 2n);
    expect(await token.unlockedSupply(start + 2n * YEAR)).to.equal((MAX_SUPPLY * 3n) / 4n);
    expect(await token.unlockedSupply(start + 3n * YEAR)).to.equal((MAX_SUPPLY * 7n) / 8n);
    expect(await token.unlockedSupply(start + 300n * YEAR)).to.equal(MAX_SUPPLY);

    await expect(
      token.connect(other).mint(other.address, 1)
    ).to.be.revertedWithCustomError(token, "NotMinter");
    await expect(
      token.mint(other.address, ethers.parseEther("1000000"))
    ).to.be.revertedWithCustomError(token, "EmissionScheduleExceeded");

    // Mint on the exact era boundary. Later transactions move the clock by seconds,
    // which unlocks a fraction of a token, not another whole token.
    await setNextTimestamp(start + YEAR);
    const unlocked = MAX_SUPPLY / 2n;
    await token.mint(other.address, unlocked);
    expect(await token.balanceOf(other.address)).to.equal(unlocked);
    expect(await token.totalMinted()).to.equal(unlocked);

    const half = unlocked / 2n;
    await token.connect(other).burn(half);
    expect(await token.totalSupply()).to.equal(unlocked - half);
    expect(await token.totalMinted()).to.equal(unlocked);
    await expect(
      token.mint(other.address, ethers.parseEther("1"))
    ).to.be.revertedWithCustomError(token, "EmissionScheduleExceeded");

    const sent = ethers.parseEther("25");
    await token.connect(other).transfer(minter.address, sent);
    expect(await token.balanceOf(minter.address)).to.equal(sent);

    await mineAt(start + 300n * YEAR);
    await token.mint(other.address, MAX_SUPPLY - unlocked);
    expect(await token.totalMinted()).to.equal(MAX_SUPPLY);
    await expect(token.mint(other.address, 1)).to.be.revertedWithCustomError(token, "CapExceeded");
  });
});

describe("FolkComputeRewardEscrow", function () {
  const WINDOW = 3n * 24n * 60n * 60n;

  async function deploy(window: bigint) {
    const [deployer, safe, alice, bob] = await ethers.getSigners();
    const Escrow = await ethers.getContractFactory("FolkComputeRewardEscrow");
    const escrow = await Escrow.deploy(safe.address, window);
    const token = await ethers.getContractAt("FolkComputeReward", await escrow.token());
    return { deployer, safe, alice, bob, escrow, token };
  }

  it("gives the deployer neither ownership nor a mint role", async function () {
    const { deployer, safe, escrow, token } = await deploy(WINDOW);
    expect(await escrow.owner()).to.equal(safe.address);
    expect(await escrow.owner()).to.not.equal(deployer.address);
    expect(await token.minter()).to.equal(await escrow.getAddress());
    expect(await token.totalSupply()).to.equal(0);
    expect(await escrow.DISPUTE_WINDOW()).to.equal(WINDOW);
    await expect(token.mint(deployer.address, 1)).to.be.revertedWithCustomError(token, "NotMinter");
    await expect(token.connect(safe).mint(safe.address, 1)).to.be.revertedWithCustomError(token, "NotMinter");

    const Escrow = await ethers.getContractFactory("FolkComputeRewardEscrow");
    await expect(Escrow.deploy(ethers.ZeroAddress, 0)).to.be.revertedWithCustomError(Escrow, "InvalidOwner");
    await expect(Escrow.deploy(safe.address, 30n * 24n * 60n * 60n + 1n)).to.be.revertedWithCustomError(
      Escrow,
      "DisputeWindowTooLong"
    );
  });

  it("mints proven claims only after the dispute window, and only within the emission schedule", async function () {
    const { deployer, safe, alice, bob, escrow, token } = await deploy(WINDOW);
    const start = await token.emissionStart();

    const early = [
      { index: 0, account: alice.address, amount: ethers.parseEther("1") },
      { index: 1, account: bob.address, amount: ethers.parseEther("2") }
    ];
    const earlyLeaves = early.map((c) => hashLeaf(c.index, c.account, c.amount));
    const earlyTree = buildTree(earlyLeaves);
    await expect(
      escrow.connect(safe).setMerkleRoot(1, earlyTree.getHexRoot(), ethers.parseEther("3"))
    ).to.be.revertedWithCustomError(escrow, "EmissionExceeded");
    await expect(
      escrow.connect(deployer).setMerkleRoot(1, earlyTree.getHexRoot(), 1)
    ).to.be.revertedWith("Ownable: caller is not the owner");

    await mineAt(start + YEAR);
    const total = ethers.parseEther("3");
    expect(await escrow.mintable()).to.be.gte(total);
    await expect(escrow.connect(safe).setMerkleRoot(1, ethers.ZeroHash, total)).to.be.revertedWithCustomError(
      escrow,
      "RootRequired"
    );
    await expect(escrow.connect(safe).setMerkleRoot(1, earlyTree.getHexRoot(), 0)).to.be.revertedWithCustomError(
      escrow,
      "TotalRequired"
    );

    await escrow.connect(safe).setMerkleRoot(1, earlyTree.getHexRoot(), total);
    await expect(
      escrow.connect(safe).setMerkleRoot(1, earlyTree.getHexRoot(), total)
    ).to.be.revertedWithCustomError(escrow, "EpochAlreadySet");

    const proof0 = earlyTree.getHexProof(earlyLeaves[0]);
    await expect(
      escrow.claim(1, 0, alice.address, early[0].amount, proof0)
    ).to.be.revertedWithCustomError(escrow, "DisputeWindowActive");

    await escrow.connect(safe).voidEpoch(1);
    expect(await escrow.merkleRoots(1)).to.equal(ethers.ZeroHash);
    expect(await escrow.outstanding()).to.equal(0);
    await escrow.connect(safe).setMerkleRoot(1, earlyTree.getHexRoot(), total);

    const opensAt = await escrow.epochClaimableAt(1);
    await setNextTimestamp(opensAt - 5n);
    await expect(
      escrow.claim(1, 0, alice.address, early[0].amount, proof0)
    ).to.be.revertedWithCustomError(escrow, "DisputeWindowActive");
    await setNextTimestamp(opensAt);

    await expect(escrow.connect(safe).voidEpoch(1)).to.be.revertedWithCustomError(escrow, "DisputeWindowClosed");
    await expect(
      escrow.claim(1, 0, alice.address, early[0].amount + 1n, proof0)
    ).to.be.revertedWithCustomError(escrow, "InvalidProof");

    await escrow.claim(1, 0, alice.address, early[0].amount, proof0);
    await escrow.connect(bob).claim(1, 1, bob.address, early[1].amount, earlyTree.getHexProof(earlyLeaves[1]));
    expect(await token.balanceOf(alice.address)).to.equal(early[0].amount);
    expect(await token.balanceOf(bob.address)).to.equal(early[1].amount);
    expect(await token.totalMinted()).to.equal(total);
    expect(await escrow.outstanding()).to.equal(0);
    await expect(
      escrow.claim(1, 0, alice.address, early[0].amount, proof0)
    ).to.be.revertedWithCustomError(escrow, "AlreadyClaimed");

    await escrow.connect(safe).transferOwnership(alice.address);
    expect(await escrow.owner()).to.equal(safe.address);
    await escrow.connect(alice).acceptOwnership();
    expect(await escrow.owner()).to.equal(alice.address);
  });

  it("cannot mint past the cap even if a root asks for more", async function () {
    const { safe, alice, escrow, token } = await deploy(0);
    const start = await token.emissionStart();
    await mineAt(start + 300n * YEAR);
    expect(await escrow.mintable()).to.equal(MAX_SUPPLY);

    const amount = MAX_SUPPLY;
    const one = hashLeaf(0, alice.address, amount);
    const tree = buildTree([one]);
    await escrow.connect(safe).setMerkleRoot(1, tree.getHexRoot(), amount);
    await escrow.claim(1, 0, alice.address, amount, tree.getHexProof(one));
    expect(await token.totalSupply()).to.equal(MAX_SUPPLY);
    expect(await token.totalMinted()).to.equal(MAX_SUPPLY);
    expect(await escrow.mintable()).to.equal(0);

    const extra = hashLeaf(0, alice.address, 1n);
    const extraTree = buildTree([extra]);
    await expect(
      escrow.connect(safe).setMerkleRoot(2, extraTree.getHexRoot(), 1)
    ).to.be.revertedWithCustomError(escrow, "EmissionExceeded");
  });
});
