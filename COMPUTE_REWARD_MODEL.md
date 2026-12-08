# FolkCompute Compute-for-Rewards Model

## Overview
This document defines the initial model for distributing FLKC tokens as rewards for compute contributions (e.g., Folding@home-style work) via the RewardEscrow contract and backend system.

## 1. Reward Pool Allocation
- **Source:** FLKC is an optional thank-you for verified work. There is no premine, no founder allocation, and no liquidity pool. See `docs/TOKENOMICS.md`.
- **Initial pool:** none. Do not fund a launch from a 1,000,000 or 21,000,000 mint.
- **Eligibility:** an epoch pays only rows with `reward_eligible = 1` and `reward_epoch IS NULL`, once. Self-reported results and Folding@home username links are not eligible unless the operator sets `ENABLE_SELF_REPORTED_REWARDS` or `ENABLE_FAH_REWARDS`. Both default off. BOINC credit verification is the planned replacement and is not built yet.

## 2. Epochs & Claim Cadence
- **Epoch length:** 24 hours by default (`EPOCH_INTERVAL_HOURS`).
- **What is included:** unpaid `reward_eligible` rows only. Publishing a root does not scan the whole history again.
- **Claim record:** `reward_claims.claimed` starts at 0. An admin `POST /api/rewards/mark-claimed` sets it. If `RPC_URL` and `ESCROW_ADDRESS` are set, reads also copy `isClaimed` from the escrow.

## 3. Reward Calculation
- **Formula (integer wei):** `FLKC_PER_TASK * tasks + FLKC_ACCURACY_MULTIPLIER * accuracyPpm / 1_000_000`.
- **Accuracy:** clamped to 0..1. A value such as `1e9` cannot increase the payout.
- **Wallets:** EIP-55 checksum at insert. The same task and wallet count once.
- **Not proof of work:** a SHA-256 over worker-supplied fields, or a public Folding@home username, does not make a row eligible.

## 4. Merkle Claim Flow
- **Backend:** Aggregates results, computes rewards, builds Merkle tree, uploads root to RewardEscrow.
- **User:** Uses desktop app to fetch proof and claim via RewardEscrow contract.
- **Unclaimed Rewards:** After claim window, unclaimed tokens can be swept back to the pool or treasury.

## 5. Parameters (Configurable)
- Reward pool size and top-up policy
- Epoch length (default: 24h)
- Max daily emission
- Minimum stake for eligibility
- Claim window duration

## 6. Security & Governance
- Only Timelock or multisig can set Merkle roots.
- All parameters adjustable by governance.
- Transparent on-chain logs for all root publications and claims.

---

*This model is a starting point and can be tuned based on community feedback and observed usage.*
