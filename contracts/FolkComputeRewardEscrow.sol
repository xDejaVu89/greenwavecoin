// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Ownable2Step } from "@openzeppelin/contracts/access/Ownable2Step.sol";
import { ReentrancyGuard } from "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import { FolkComputeReward } from "./FolkComputeReward.sol";

/**
 * @title FolkComputeRewardEscrow
 * @notice Publishes merkle roots and mints {FolkComputeReward} to claimants.
 *
 * The escrow deploys the token and is its immutable minter. The owner cannot mint.
 * Pass the multisig or timelock as `initialOwner`; the deployer is not left as owner.
 * Ownership changes after that are two-step, so a wrong address cannot accept by accident
 * and a hot key is not required to finish the handoff.
 *
 * A root is not claimable until {DISPUTE_WINDOW} has elapsed. During that window the owner
 * may {voidEpoch} and publish a replacement. After the window the root is final.
 * The window is immutable: the owner cannot set it to zero later to skip review.
 *
 * Leaf format matches backend `reward.service.ts` and {RewardEscrowV2}:
 * keccak256(abi.encodePacked(index, account, amount)), with sorted-pair proofs.
 *
 * This contract does not require a token stake. Buying FLKC is not a condition of receiving it.
 */
contract FolkComputeRewardEscrow is Ownable2Step, ReentrancyGuard {
    /// @notice Longest dispute window the constructor accepts.
    uint256 public constant MAX_DISPUTE_WINDOW = 30 days;

    FolkComputeReward public immutable token;
    /// @notice Seconds a root must wait before claims. Chosen once, at deployment.
    uint256 public immutable DISPUTE_WINDOW;

    /// @notice Sum of published totals that have not yet been minted
    uint256 public outstanding;
    mapping(uint256 => bytes32) public merkleRoots;
    mapping(uint256 => uint256) public epochTotals;
    mapping(uint256 => bool) public epochRootSet;
    mapping(uint256 => uint256) public epochClaimableAt;
    mapping(uint256 => uint256) public epochClaimed;
    mapping(uint256 => mapping(uint256 => uint256)) private claimedBitMap;

    event MerkleRootSet(uint256 indexed epoch, bytes32 root, uint256 total);
    event Claimed(uint256 indexed epoch, uint256 indexed index, address indexed account, uint256 amount);
    event EpochVoided(uint256 indexed epoch);

    error InvalidOwner();
    error DisputeWindowTooLong();
    error RootRequired();
    error TotalRequired();
    error EpochAlreadySet();
    error EmissionExceeded();
    error EpochNotSet();
    error DisputeWindowClosed();
    error AlreadyClaimed();
    error RootNotSet();
    error DisputeWindowActive();
    error InvalidProof();
    error EpochAllocationExceeded();

    /**
     * @param initialOwner Multisig or timelock that may publish and void roots. Not the deployer, unless those are the same address on purpose.
     * @param disputeWindow_ Seconds before a root becomes claimable. Zero is allowed when the owner is itself a timelock. Maximum is {MAX_DISPUTE_WINDOW}.
     */
    constructor(address initialOwner, uint256 disputeWindow_) {
        if (initialOwner == address(0)) revert InvalidOwner();
        if (disputeWindow_ > MAX_DISPUTE_WINDOW) revert DisputeWindowTooLong();
        token = new FolkComputeReward(address(this));
        DISPUTE_WINDOW = disputeWindow_;
        _transferOwnership(initialOwner);
    }

    /**
     * @notice How much the schedule still allows this escrow to allocate
     * @dev Published but unclaimed totals count as committed, so a root cannot reserve
     *      more than the schedule has unlocked even if nobody has claimed yet.
     */
    function mintable() public view returns (uint256) {
        uint256 unlocked = token.unlockedSupply(block.timestamp);
        uint256 committed = token.totalMinted() + outstanding;
        if (committed >= unlocked) return 0;
        return unlocked - committed;
    }

    /**
     * @notice Publish the merkle root for one epoch
     * @param epoch Epoch id. Reverts if this epoch already has a live root.
     * @param root Sorted-pair merkle root. Must be non-zero.
     * @param total Sum of the leaf amounts. Must be non-zero and within {mintable}.
     */
    function setMerkleRoot(uint256 epoch, bytes32 root, uint256 total) external onlyOwner {
        if (root == bytes32(0)) revert RootRequired();
        if (total == 0) revert TotalRequired();
        if (epochRootSet[epoch]) revert EpochAlreadySet();
        if (total > mintable()) revert EmissionExceeded();
        epochRootSet[epoch] = true;
        merkleRoots[epoch] = root;
        epochTotals[epoch] = total;
        outstanding += total;
        epochClaimableAt[epoch] = block.timestamp + DISPUTE_WINDOW;
        emit MerkleRootSet(epoch, root, total);
    }

    /**
     * @notice Cancel a root before its dispute window ends
     * @param epoch Epoch whose root is still inside the window and has no claims
     */
    function voidEpoch(uint256 epoch) external onlyOwner {
        if (!epochRootSet[epoch]) revert EpochNotSet();
        if (block.timestamp >= epochClaimableAt[epoch]) revert DisputeWindowClosed();
        outstanding -= epochTotals[epoch];
        epochRootSet[epoch] = false;
        merkleRoots[epoch] = bytes32(0);
        epochTotals[epoch] = 0;
        epochClaimableAt[epoch] = 0;
        emit EpochVoided(epoch);
    }

    function isClaimed(uint256 epoch, uint256 index) public view returns (bool) {
        uint256 wordIndex = index / 256;
        uint256 bitIndex = index % 256;
        return (claimedBitMap[epoch][wordIndex] & (1 << bitIndex)) != 0;
    }

    function _setClaimed(uint256 epoch, uint256 index) private {
        uint256 wordIndex = index / 256;
        uint256 bitIndex = index % 256;
        claimedBitMap[epoch][wordIndex] |= (1 << bitIndex);
    }

    /**
     * @notice Mint the caller's proven reward. Anyone may submit a proof; the tokens go to `account`.
     */
    function claim(
        uint256 epoch,
        uint256 index,
        address account,
        uint256 amount,
        bytes32[] calldata merkleProof
    ) external nonReentrant {
        if (isClaimed(epoch, index)) revert AlreadyClaimed();
        bytes32 root = merkleRoots[epoch];
        if (root == bytes32(0)) revert RootNotSet();
        if (block.timestamp < epochClaimableAt[epoch]) revert DisputeWindowActive();
        bytes32 node = keccak256(abi.encodePacked(index, account, amount));
        if (!verify(merkleProof, root, node)) revert InvalidProof();
        uint256 nextClaimed = epochClaimed[epoch] + amount;
        if (nextClaimed > epochTotals[epoch]) revert EpochAllocationExceeded();
        _setClaimed(epoch, index);
        epochClaimed[epoch] = nextClaimed;
        outstanding -= amount;
        token.mint(account, amount);
        emit Claimed(epoch, index, account, amount);
    }

    /// @notice Sorted-pair merkle check. Same ordering as `merkletreejs` `{ sortPairs: true }`.
    function verify(bytes32[] calldata proof, bytes32 root, bytes32 leaf) public pure returns (bool) {
        bytes32 computed = leaf;
        for (uint256 i = 0; i < proof.length; i++) {
            bytes32 proofElement = proof[i];
            if (computed <= proofElement) {
                computed = keccak256(abi.encodePacked(computed, proofElement));
            } else {
                computed = keccak256(abi.encodePacked(proofElement, computed));
            }
        }
        return computed == root;
    }
}
