# FolkCompute (FLKC)

FolkCompute is a fair-launch token. It has not been sold. The intended reward is verified useful compute, with rewards planned around verified BOINC science credit. Nothing in this repository has been deployed as FolkCompute.

The previous project, GreenWaveCoin (LEGACY_GWC), stays on-chain until it is retired. Its addresses, upgrade manifests, and old launch write-ups are in [`legacy/gwc`](legacy/gwc). Those records are not FolkCompute contracts.

## What is in this repo

```
contracts/          FolkCompute, staking, timelock, and reward escrow (not deployed)
backend/            Task coordinator. Admin and worker routes fail closed without API keys.
ai-worker/          Contributor worker. It does not embed an API key.
desktop/            Electron wallet and rewards UI
test/               Hardhat tests
legacy/gwc/         Retired GreenWaveCoin (LEGACY_GWC) deployment records and archived claims
```

## Token

The launch policy is a fair launch. FLKC is an optional thank-you for verified useful compute, planned around BOINC credit. There is no premine, no founder allocation, no liquidity pool, and no sale or price promotion. Details are in [docs/TOKENOMICS.md](docs/TOKENOMICS.md).

`contracts/FolkCompute.sol` `initialize` still mints 21,000,000 tokens to the owner. That mint is not the launch policy. Do not deploy this initializer as FolkCompute. A figure of 1,000,000 in older docs was a different draft and is withdrawn.

| | |
| --- | --- |
| Name | FolkCompute |
| Symbol | FLKC |
| Status | Not deployed |
| Launch policy | Zero premine. Rewards only for verified work. No founder share. No liquidity. |
| Current `initialize` | Mints 21,000,000 to the owner. Not the policy. Do not deploy as-is. |

Do not point a wallet, worker, or script at a GreenWaveCoin (LEGACY_GWC) address and treat the balance as FLKC.

## Development

```bash
npm install
npx hardhat compile
npm test

cd backend && npm install && npm test
```

Copy `.env.example` to `.env` for local work. `ADMIN_API_KEY` and `WORKER_API_KEY` must be set or the coordinator rejects those routes. Do not commit `.env`, wallet backups, or private keys.

Deployment scripts exist for a future launch. Do not run them against mainnet or testnet to invent a FolkCompute deployment, and do not point them at the LEGACY_GWC proxies as if they were FLKC.

## Placeholders

These hosts are not live. They are names for the relaunch, not the old site:

- `https://folkcompute.com`
- `https://api.folkcompute.com`
- `security@folkcompute.com`

The old coordinator host `api.greenwavecoin.com` is LEGACY_GWC. The git remote is still `https://github.com/xDejaVu89/greenwavecoin` until that slug is renamed.

## Security

There is no deployed multisig, no funded bug bounty, and no external audit on record. See [SECURITY.md](SECURITY.md). Report issues through that file rather than through the archived GreenWaveCoin (LEGACY_GWC) bounty write-up.

**License**: MIT
