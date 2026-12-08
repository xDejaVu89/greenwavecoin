# FolkCompute contracts

Two different tokens live in this folder. They share a name and a symbol. They are not the same deployment, and a balance of one is not a balance of the other.

Nothing in this change is deployed. Upgrading a live proxy, and deploying the fair-launch token, are human steps. Do not point a wallet or a worker at an address under `legacy/gwc` and treat it as this token.

## Fair-launch reward: `FolkComputeReward`

`FolkComputeReward` is the token for the new direction: volunteers donate idle computer power, and FLKC is an optional thank-you minted only for verified work.

`FolkComputeRewardEscrow` deploys the token in its constructor and is the token's only minter. The deployer of the escrow is not left as owner. Pass a multisig or a timelock as `initialOwner`. Later ownership changes are two-step (`transferOwnership` then `acceptOwnership`).

| Rule | How it is enforced |
| --- | --- |
| No premine | The token constructor mints nothing. `totalSupply` and `totalMinted` start at 0. |
| No admin mint | The token has no owner. `mint` reverts unless `msg.sender` is the immutable `minter`. The escrow has no function that mints except `claim`. |
| One minter | `minter` is set once, to the escrow, and there is no setter. A bug in the escrow cannot be fixed by pointing minting at a new contract. |
| Hard cap | `MAX_SUPPLY` is 21,000,000 FLKC. `totalMinted` never decreases, so a burn does not open room for another mint. |
| Fixed halving emission | See the schedule below. It is constants, not parameters an admin can change. |
| No transfer fee | A transfer delivers the amount that was sent. |
| No stake-to-earn gate | Claiming does not require holding or staking FLKC. |

The contract is not upgradeable. That is deliberate: an upgrade admin would be an admin who can change the cap, the minter, or the schedule. The cost is that a defect shipped to mainnet stays there. Read the tests and this file before deploying.

### Emission schedule

`HALVING_PERIOD` is 365 days of 24 hours, measured from `emissionStart` (the timestamp of the escrow deployment). It is not a calendar year, so leap days do not move the boundary.

Era `n` (starting at 0) unlocks `MAX_SUPPLY / 2^(n+1)`. At the start of era `n` the unlocked supply is `MAX_SUPPLY - MAX_SUPPLY / 2^n`.

| Era | Unlocked at the start | Emitted during the era |
| --- | ---: | ---: |
| 0 | 0 | 10,500,000 |
| 1 | 10,500,000 | 5,250,000 |
| 2 | 15,750,000 | 2,625,000 |
| 3 | 18,375,000 | 1,312,500 |

The series sums to 21,000,000. Integer division can leave a few wei locked until a later era. `unlockedSupply` never returns more than the cap. By era 85 the cap is fully unlocked; the function also returns the cap for extremely large timestamps so a 256-bit shift cannot revert.

`mintable()` on the escrow is the unlocked supply minus tokens already minted minus totals of roots that are published but not yet claimed. A root whose `total` is larger than `mintable()` is rejected. Claims mint at claim time, and the token checks the schedule again.

This schedule is front-loaded. Half of the cap unlocks in the first 365 days. That is the arithmetic of a halving series that sums to 21,000,000, not a separate treasury allocation. There is no founder share hiding in era 0: every token in that era still has to be claimed against a merkle root.

### Roots, disputes, and the backend

The leaf is `keccak256(abi.encodePacked(index, account, amount))`. Proofs are sorted pairs, which is what `merkletreejs` produces with `{ sort: true }` (that flag sorts leaves and pairs). This is the same leaf `backend/src/services/reward.service.ts` builds in `hashLeaf`. Do not change it.

`DISPUTE_WINDOW` is chosen in the constructor and cannot be changed afterwards. The maximum is 30 days.

- While the window is open, the owner may `voidEpoch` and publish a corrected root. Claims revert.
- When the window has passed, the root cannot be replaced and `voidEpoch` reverts.
- A window of 0 means the root is claimable on the next block and cannot be voided. Use that only when the owner is a timelock whose own delay is the review period.
- A window of 3 days is the recommended value when the owner is a Safe that can publish without waiting.

`setMerkleRoot(epoch, root, total)` reverts if `total` is 0, if the epoch already has a live root, or if `total` exceeds `mintable()`. `claim` reverts if the running total of claims for that epoch would pass `total`, even if the proof is valid. That stops a root whose leaves add up to more than the number the owner declared.

## Legacy token: `FolkCompute`

`FolkCompute`, `FolkComputeStaking`, `FolkComputeTimelock`, `RewardEscrow`, and `RewardEscrowV2` are the older fee-on-transfer system. `FolkCompute.initialize` still mints 21,000,000 tokens to `owner_`. That is the legacy premine.

An upgrade does not run `initialize` again, so deleting that mint would not take tokens back from holders, and this source has no function that seizes balances. Burning or reminting on upgrade would be a seizure, and this code does not do it. There is also no second mint. The fair-launch rules live on `FolkComputeReward`, not on this contract. Do not deploy `FolkCompute` as the new reward token.

`FolkCompute` was reconstructed from damaged sources and may not match bytecode that was deployed for the retired project. Addresses and notes for that project stay in `legacy/gwc`. If the storage layout of a live implementation does not match this source, do not upgrade it.

### Fixes that matter if a proxy is ever upgraded

Storage changes are limited to what an upgrade can survive:

- `emergencyPauser` on `FolkCompute` is packed into the spare bytes of the `_inFeeDistribution` slot. `__gap` is unchanged.
- `emergencyPauser` on `FolkComputeStaking` is appended after `rewardPool`.
- The timelock and the escrow contracts gain no storage that an existing proxy would have to adopt. The escrows are not proxies. Their fixes apply to a new deployment only.

Behavior:

- `batchTransfer` is an ordinary multi-transfer. Each leg pays the transfer fee and is subject to the flash-loan limits. It no longer sets the internal fee-distribution flag, so a caller cannot use it to skip the 0.3% fee or `maxTransferAmount`.
- The implementation constructor calls `_disableInitializers()`. A proxy can still be initialized. The implementation contract cannot.
- `unstake` always returns principal once the minimum period has passed. Zero rewards, or a reward pool that cannot cover them, do not revert. Whatever the pool can pay is paid, and the rest stays in `accumulatedRewards` until `claimRewards`.
- `harvestRewards` adds tokens that arrived by direct transfer (including the staking share of the transfer fee) to `rewardPool`. Stake, unstake, claim, and `addToRewardPool` harvest first. The credit is only the surplus above `totalStaked + rewardPool`, so it cannot treat principal as rewards.
- `FolkComputeTimelock._authorizeUpgrade` allows the upgrade only when the timelock is calling itself, which is what `execute` does after the delay. An EOA with `TIMELOCK_ADMIN_ROLE` can still manage roles, and it cannot skip the delay. That role should be renounced down to the timelock itself by a human; this code does not renounce it, because existing tests and a live admin depend on the role remaining until that decision is made.
- `pause` on the token can be called immediately by `emergencyPauser`. Before the timelock is enabled, the owner can pause and unpause. After `enableTimelock`, unpause is only the timelock. Set the pauser to a multisig that is not the timelock, before enabling the timelock, or the first appointment has to wait out a scheduled call. The same split exists on the staking contract. A guardian cannot unpause.
- `RewardEscrow` and `RewardEscrowV2` reject `total == 0`, reject a second root for an epoch (the old check was `epochTotals == 0`, so a zero total could be overwritten), reject a total the contract's token balance cannot cover, and cap claims at the declared total. Transfers use SafeERC20, so a token that succeeds without returning a bool still pays. `setDisputeWindow` and `voidEpoch` give the owner a review period. The leaf format is unchanged. Ownership is `Ownable`: transfer it to a multisig or timelock before publishing. These contracts pay from a balance. They do not mint.

`FolkComputeV2` is still only a `version()` rehearsal on top of `FolkCompute`. It is not the fair-launch token.

## What a human has to do

This repository does not deploy or upgrade as part of the contract change.

### Deploy the fair-launch token

1. Decide the owner. A Safe is the normal choice. A timelock is the choice when publishing itself should wait. Do not leave a hot EOA as owner.
2. Decide `disputeWindow`. 3 days with a Safe. 0 only when the owner's own delay is the review. The constructor reverts above 30 days. The value is permanent.
3. From the owner's tooling, deploy `FolkComputeRewardEscrow(initialOwner, disputeWindow)`. That deployment creates `FolkComputeReward`.
4. Read back, from the chain and not from this repo: `token.totalSupply() == 0`, `token.totalMinted() == 0`, `token.minter() == escrow`, `escrow.owner() == initialOwner`, `escrow.DISPUTE_WINDOW()` is the value you passed. Confirm there is no `setMinter` and no token owner.
5. Point the epoch publisher at this escrow. Publish `setMerkleRoot` only for work the backend has already verified. Claims mint FLKC. Do not prefund the escrow, do not add a liquidity pool, and do not sell the tokens.
6. Keep the owner key as the Safe or the timelock. Handing it to an EOA later is a two-step transfer, and it undoes the point of the review window.

### Upgrade a legacy proxy

Do this only after a storage diff against the live implementation. A mismatch means stop.

1. The token, the staking contract, and the timelock are UUPS. Schedule `upgradeTo` through the timelock and wait out its delay. Calling `upgradeTo` on the timelock from the admin EOA reverts with `DirectUpgradeForbidden`.
2. Set `emergencyPauser` on the token (and on staking, if you want the same split) to a multisig. Unpause still goes through the timelock.
3. `harvestRewards` on staking can be called by anyone after the upgrade. It does not need a privileged sender.
4. `RewardEscrow` and `RewardEscrowV2` cannot be upgraded in place. Deploying a new one is a separate decision, and it is not the fair-launch token. The fair-launch escrow mints; those escrows only transfer a balance they already hold.

## Tests

`test/contract-regressions.test.ts` covers the legacy fixes. `test/FolkComputeReward.test.ts` covers the cap, the halving boundaries, the refusal of admin and non-minter mints, the dispute window, and a claim whose tree is built the way the backend builds it.

```bash
npx hardhat test
npx solhint 'contracts/**/*.sol'
```
