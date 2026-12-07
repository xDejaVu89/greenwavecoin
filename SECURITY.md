# Security Policy

FolkCompute (FLKC) is not deployed. This file describes the code in this repository. It does not describe a live bounty, a staffed incident team, or an admin multisig.

## What is not in place

- No FolkCompute contracts are deployed.
- No multisig controls this project. Guides that said a 3-of-5 Gnosis Safe was already in use were archived under `legacy/gwc/docs`.
- No bug bounty is funded. Dollar amounts in the archived GreenWaveCoin (LEGACY_GWC) bounty note were never a program you can claim against.
- No external audit report is included in this repository.
- The coordinator does not run with open admin or worker routes. If `ADMIN_API_KEY` or `WORKER_API_KEY` is unset, those endpoints reject requests.

The retired GreenWaveCoin (LEGACY_GWC) contracts are still on-chain. Their addresses are historical records in `legacy/gwc`. Do not treat them as FolkCompute.

## Disclosure

If you find a vulnerability in this codebase:

1. Do not open a public issue with exploit details.
2. Email `security@folkcompute.com`. That address is a placeholder until a mailbox is actually set up. Until then, use a private report to the repository maintainers.
3. Include what is affected, how to reproduce it, and the impact.

There is no published reward schedule.

## Keys

`WALLET_BACKUP.txt` was removed from the tree. The key that file contained is burned. History was not rewritten, so assume the old secret is public. Do not reuse that wallet.

Do not commit `.env` files, keystores, seed phrases, or private keys. `.gitignore` covers the usual filenames; it cannot clean history.

## Contract notes

The token, staking, and timelock contracts are upgradeable (UUPS) and use OpenZeppelin patterns, including pause and a timelock controller. Those are code features. They are not evidence that a timelock or multisig is deployed for FolkCompute.

A private key in `.env` can deploy and administer anything those scripts target. Keep that key offline and do not run the deployment scripts against a public network from this rebrand.
