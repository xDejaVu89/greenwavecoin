// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { FolkCompute } from "./FolkCompute.sol";

/**
 * @title FolkComputeV2
 * @dev V2 implementation for rehearsal. Appends no storage of its own; adds version().
 *      Inherits the legacy FolkCompute fixes. This is not the fair-launch token.
 * IMPORTANT: Do not modify existing storage. Only append new variables at the end if needed.
 * emergencyPauser lives on FolkCompute, packed into the _inFeeDistribution slot.
 */
contract FolkComputeV2 is FolkCompute {
    /// @notice Returns the version number of the implementation
    function version() external pure returns (uint256) {
        return 2;
    }
}
