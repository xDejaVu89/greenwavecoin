// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import { ERC20Burnable } from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import { ERC20Permit } from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";

/**
 * @title FolkComputeReward
 * @notice Fair-launch FLKC. Non-upgradeable on purpose: there is no admin who can change the rules.
 *
 * Nothing is minted in the constructor. The only minter is the address passed at deployment,
 * which {FolkComputeRewardEscrow} sets to itself. There is no function to change the minter,
 * no owner, no transfer fee, and no other mint path.
 *
 * Emission is a fixed halving schedule that sums to {MAX_SUPPLY}. Era 0 unlocks half of the
 * cap over {HALVING_PERIOD}, era 1 unlocks a quarter, and so on. `totalMinted` never decreases,
 * so burning tokens does not create a new allowance to mint.
 *
 * A direct deployment makes the deployer the minter. The project token is the one created by
 * the escrow constructor, whose minter is that escrow. Check `minter` before treating an
 * address as FolkCompute.
 */
contract FolkComputeReward is ERC20, ERC20Burnable, ERC20Permit {
    /// @notice Hard cap. Also the sum of the infinite halving series, before integer dust.
    uint256 public constant MAX_SUPPLY = 21_000_000 ether;
    /// @notice Length of one halving era. 365 days, not a calendar year, so the schedule does not depend on leap days.
    uint256 public constant HALVING_PERIOD = 365 days;

    /// @notice The only address that may mint. Immutable.
    address public immutable minter;
    /// @notice Timestamp at which era 0 starts. Minting before this moment is impossible.
    uint256 public immutable emissionStart;
    /// @notice Cumulative amount minted. Burns do not reduce this.
    uint256 public totalMinted;

    error NotMinter();
    error InvalidAmount();
    error EmissionScheduleExceeded();
    error CapExceeded();

    /**
     * @param minter_ Sole minter. The escrow passes its own address.
     */
    constructor(address minter_) ERC20("FolkCompute", "FLKC") ERC20Permit("FolkCompute") {
        if (minter_ == address(0)) revert NotMinter();
        minter = minter_;
        emissionStart = block.timestamp;
    }

    // `%` below is the offset inside the current halving era, not a random source.
    // slither-disable-start weak-prng
    /**
     * @notice Supply that the schedule has unlocked by `timestamp`
     * @dev Era `n` (0-based) unlocks `MAX_SUPPLY / 2^(n+1)`. At the start of era `n` the unlocked
     *      supply is `MAX_SUPPLY - MAX_SUPPLY / 2^n`. Integer division can leave a few wei locked
     *      until a later era; the result never exceeds {MAX_SUPPLY}.
     * @param timestamp Unix time to evaluate. Values before {emissionStart} unlock nothing.
     * @return unlocked Amount that may have been minted by `timestamp`
     */
    function unlockedSupply(uint256 timestamp) public view returns (uint256 unlocked) {
        if (timestamp <= emissionStart) return 0;
        uint256 elapsed = timestamp - emissionStart;
        uint256 era = elapsed / HALVING_PERIOD;
        // A uint256 shift of 256 or more reverts. By era 85 the cap is already fully unlocked.
        if (era >= 255) return MAX_SUPPLY;
        uint256 elapsedInEra = elapsed % HALVING_PERIOD;
        uint256 already = MAX_SUPPLY - (MAX_SUPPLY >> era);
        uint256 eraBudget = MAX_SUPPLY >> (era + 1);
        unlocked = already + ((eraBudget * elapsedInEra) / HALVING_PERIOD);
        if (unlocked > MAX_SUPPLY) return MAX_SUPPLY;
    }
    // slither-disable-end weak-prng

    /**
     * @notice Mint `amount` to `to` if the caller is the minter and the schedule allows it
     * @param to Recipient of newly minted tokens
     * @param amount Amount in wei
     */
    function mint(address to, uint256 amount) external {
        if (msg.sender != minter) revert NotMinter();
        if (amount == 0) revert InvalidAmount();
        uint256 minted = totalMinted + amount;
        if (minted > MAX_SUPPLY) revert CapExceeded();
        if (minted > unlockedSupply(block.timestamp)) revert EmissionScheduleExceeded();
        totalMinted = minted;
        _mint(to, amount);
    }
}
