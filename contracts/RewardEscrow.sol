// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { SafeERC20 } from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/**
 * @title RewardEscrow
 * @notice Merkle-claim escrow for legacy FLKC balances. The owner should be a multisig or timelock.
 *
 * Leaf format, shared with the backend hasher: keccak256(abi.encodePacked(index, account, amount)).
 * Proofs are sorted pairs. An epoch root cannot be replaced. `total` must be non-zero and the
 * running allocation cannot exceed this contract's token balance. Claims use SafeERC20.
 * When {disputeWindow} is non-zero, claims wait until that many seconds after the root is published,
 * and the owner may {voidEpoch} during the wait.
 */
contract RewardEscrow is Ownable {
    using SafeERC20 for IERC20;

    IERC20 public immutable token;
    /// @notice Seconds after a root is published before claims open. Zero means the next block.
    uint256 public disputeWindow;
    /// @notice Sum of epoch totals not yet paid out
    uint256 public outstanding;
    // epoch => merkle root
    mapping(uint256 => bytes32) public merkleRoots;
    // epoch => total rewards allocated
    mapping(uint256 => uint256) public epochTotals;
    // epoch => the root has been published and not voided
    mapping(uint256 => bool) public epochRootSet;
    // epoch => timestamp at which claims may start
    mapping(uint256 => uint256) public epochClaimableAt;
    // epoch => amount already claimed
    mapping(uint256 => uint256) public epochClaimed;
    // epoch => claimed bitmap
    mapping(uint256 => mapping(uint256 => uint256)) private claimedBitMap;

    event MerkleRootSet(uint256 indexed epoch, bytes32 root, uint256 total);
    event Claimed(uint256 indexed epoch, uint256 indexed index, address indexed account, uint256 amount);
    event DisputeWindowUpdated(uint256 disputeWindow);
    event EpochVoided(uint256 indexed epoch);

    constructor(address token_) {
        require(token_ != address(0), "token required");
        token = IERC20(token_);
    }

    /**
     * @notice How long published roots must sit before they can be claimed
     * @dev Only the owner (multisig or timelock) can change this. Epochs already published
     *      keep the deadline they were given.
     * @param newWindow Delay in seconds. This contract does not cap it; prefer the fair-launch escrow for a capped window.
     */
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
     * @notice Drop a root that is still inside its dispute window so a corrected one can be published
     * @param epoch Epoch to void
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
