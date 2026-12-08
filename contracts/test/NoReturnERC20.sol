// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title NoReturnERC20
 * @notice Test double whose `transfer` succeeds without returning a bool.
 * @dev High-level Solidity calls that expect a bool revert on this token.
 *      SafeERC20 treats the empty return as success.
 */
contract NoReturnERC20 {
    mapping(address => uint256) public balanceOf;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
    }
}
