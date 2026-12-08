# FolkCompute token policy

FolkCompute (FLKC) is an optional thank-you for verified useful compute. It is not a product that is sold, priced, or seeded into a market.

## Fair launch

- Zero premine. No tokens are set aside before verified work exists.
- No founder share, team allocation, advisor allocation, or partner allocation.
- No liquidity pool, no market-making, and no launch price.
- FLKC is never sold and is never promoted by a price target, market cap, or fully diluted valuation.
- Rewards, when they exist, are only for compute that the coordinator can actually verify.

The planned verification is BOINC credit for real science projects. That integration is not in this repository yet. Until it is, the coordinator does not pay self-reported AI results or Folding@home username links unless an operator deliberately turns on a flag that defaults to off. See `backend/.env.example`.

## What the contract code does today

`contracts/FolkCompute.sol` `initialize` still mints 21,000,000 tokens to the owner. That mint is not the launch policy. Do not deploy it as FolkCompute. A separate contracts change is responsible for bringing the token in line with the fair launch. This document does not authorise that mint, a team vesting schedule, or a liquidity seed.

## What older pages claimed

Pages that described a $21,000,000 market cap, a $70 launch price, a 15% team or advisor share, a public float, or a liquidity pool were describing a retired plan. Those figures are not targets. They must not be copied into a deploy script, an `.env` file, or a public announcement.

Archived GreenWaveCoin (LEGACY_GWC) write-ups under `legacy/gwc/` are historical records of a different project. They are not FolkCompute tokenomics.

## Supply

There is no announced maximum supply and no announced circulating supply. Any number in an old checklist (including 1,000,000 and 21,000,000) is not a commitment. The only honest statement until the contract matches this policy is: FolkCompute is not deployed, and a fair launch mints nothing up front.

## Rewards

An epoch pays only reward-eligible results that have not been included in an earlier epoch. Amounts are integer wei. A result is not eligible just because a worker hashed its own accuracy figure or because a Folding@home username is public.

Operators who choose to pay a specific historical row once can mark that row `reward_eligible = 1` in SQLite. The following epoch includes it once and then sets `reward_epoch` so it is not paid again.
