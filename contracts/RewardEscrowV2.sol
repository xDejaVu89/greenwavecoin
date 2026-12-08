// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import { IStakingRequirement } from "./IStakingRequirement.sol";

/**
 * @title RewardEscrowV2
 * @notice Merkle-claim escrow for legacy FLKC balances, with an optional staking gate.
 *
 * The owner should be a multisig or timelock, not a hot EOA. Transfer ownership before publishing roots.
 * This contract is not a proxy: source fixes apply to a new deployment, not to an escrow already on chain.
 *
 * Leaf format, shared with backend `reward.service.ts`: keccak256(abi.encodePacked(index, account, amount)).
 * Proofs are sorted pairs. Do not change the leaf encoding.
 */
contract RewardEscrowV2 is Ownable {
    using SafeERC20 for IERC20;

    IERC20 public immutable token;
    IStakingRequirement public stakingRequirement;
    /// @notice Seconds after a root is published before claims open. Zero means the next block.
    uint256 public disputeWindow;
    /// @notice Sum of epoch totals not yet paid out
    uint256 public outstanding;
    // epoch => merkle root
    mapping(uint256 => bytes32) public merkleRoots;
    // epoch => total rewards allocated
    mapping(uint256 => uint256) public epochTotals;
    mapping(uint256 => bool) public epochRootSet;
    mapping(uint256 => uint256) public epochClaimableAt;
    mapping(uint256 => uint256) public epochClaimed;
    // epoch => claimed bitmap
    mapping(uint256 => mapping(uint256 => uint256)) private claimedBitMap;

    event MerkleRootSet(uint256 indexed epoch, bytes32 root, uint256 total);
    event Claimed(uint256 indexed epoch, uint256 indexed index, address indexed account, uint256 amount);
    event StakingRequirementSet(address indexed stakingContract);
    event DisputeWindowUpdated(uint256 disputeWindow);
    event EpochVoided(uint256 indexed epoch);

    constructor(address token_) {
        require(token_ != address(0), "token required");
        token = IERC20(token_);
    }

    /// @notice Delay before a published root becomes claimable. Already published epochs keep their deadline.
    function setDisputeWindow(uint256 newWindow) external onlyOwner {
        disputeWindow = newWindow;
        emit DisputeWindowUpdated(newWindow);
    }

    function setMerkleRoot(uint256 epoch, bytes32 root, uint256 total) external onlyOwner {
        require(root != bytes32(0), "root required");
        require(total > 0, "total required");
        require(!epochRootSet[epoch], "epoch already set");
        require(outstanding + total <= token.balanceOf(address(this)), "insufficient funding");
        epochRootSet[epoch] = true;
        merkleRoots[epoch] = root;
        epochTotals[epoch] = total;
        outstanding += total;
        epochClaimableAt[epoch] = block.timestamp + disputeWindow;
        emit MerkleRootSet(epoch, root, total);
    }

    /**
     * @notice Drop a root that is still inside its dispute window
     * @param epoch Epoch to void. It may be published again with a corrected root.
     */
    function voidEpoch(uint256 epoch) external onlyOwner {
        require(epochRootSet[epoch], "epoch not set");
        require(block.timestamp < epochClaimableAt[epoch], "window closed");
        require(epochClaimed[epoch] == 0, "claims started");
        outstanding -= epochTotals[epoch];
        epochRootSet[epoch] = false;
        merkleRoots[epoch] = bytes32(0);
        epochTotals[epoch] = 0;
        epochClaimableAt[epoch] = 0;
        emit EpochVoided(epoch);
    }

    function setStakingRequirement(address stakingContract) external onlyOwner {
        stakingRequirement = IStakingRequirement(stakingContract);
        emit StakingRequirementSet(stakingContract);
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

    function claim(
        uint256 epoch,
        uint256 index,
        address account,
        uint256 amount,
        bytes32[] calldata merkleProof
    ) external {
        require(!isClaimed(epoch, index), "already claimed");
        require(merkleRoots[epoch] != bytes32(0), "root not set");
        if (address(stakingRequirement) != address(0)) {
            require(stakingRequirement.hasMinimumStake(account), "stake required");
        }
        require(block.timestamp >= epochClaimableAt[epoch], "dispute window");
        // Verify proof. Leaf format must stay keccak256(abi.encodePacked(index, account, amount)).
        bytes32 node = keccak256(abi.encodePacked(index, account, amount));
        require(verify(merkleProof, merkleRoots[epoch], node), "invalid proof");
        epochClaimed[epoch] += amount;
        require(epochClaimed[epoch] <= epochTotals[epoch], "allocation exceeded");
        _setClaimed(epoch, index);
        outstanding -= amount;
        token.safeTransfer(account, amount);
        emit Claimed(epoch, index, account, amount);
    }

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
