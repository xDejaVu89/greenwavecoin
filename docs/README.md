# FolkCompute docs

FolkCompute (FLKC) is a fair-launch thank-you for verified useful compute. It has not been deployed. It is not sold, it has no founder allocation, and it has no liquidity pool or launch price.

`contracts/FolkCompute.sol` `initialize` still mints 21,000,000 tokens to the owner. That mint is not the launch policy. Do not deploy it as FolkCompute. Older sentences that said the supply was 1,000,000 were a different draft and are withdrawn.

BOINC credit for real science projects is the planned way to verify work. It is not implemented in this repository yet.

## Documents in this folder

| File | What it is |
| --- | --- |
| `TOKENOMICS.md` | Fair-launch policy. Replaces the retired price and allocation plan. |
| `DEPLOYMENT.md` | Deployment notes. Do not treat them as a licence to deploy the current initializer. |
| `DEPLOYMENT_CHECKLIST.md` | Checklist draft. |
| `MAINNET_CHECKLIST.md` | Checklist draft. Supply figures in it are not policy if they disagree with `TOKENOMICS.md`. |
| `SECURITY.md` | How to report a problem. |
| `SECURITY_CHECKLIST.md` | Review notes. |
| `UPGRADE_GUIDE.md` | UUPS upgrade notes. |
| `UPGRADES.md` | Older upgrade notes. |
| `OPERATIONS_RUNBOOK.md` | Operational notes. |
| `MONITORING.md` | Monitoring notes. |
| `AUDIT_REQUEST.md` | Audit preparation notes. There is no completed external audit. |

These files are not in this folder. Older inventories that listed them were wrong. Copies that exist are archived under `legacy/gwc/docs/` and describe GreenWaveCoin (LEGACY_GWC), not FolkCompute:

- `BUG_BOUNTY.md`
- `MULTISIG_SETUP.md`
- `PRODUCTION_READY_SUMMARY.md`
- `LAUNCH_READY.md`
- `FINAL_REVIEW.md`

## Development

Requirements: Node.js 20+, npm, Hardhat.

```bash
npm install
npx hardhat compile
npm test

cd backend && npm install && npm test && npm run lint
```

Copy `.env.example` to `.env` for local contract tooling, and `backend/.env.example` for the coordinator. `ADMIN_API_KEY` and `WORKER_API_KEY` must be set or the coordinator rejects those routes. `ENABLE_SELF_REPORTED_REWARDS` and `ENABLE_FAH_REWARDS` default off.

## Contract address

FolkCompute is not deployed. An Amoy address that appears in older notes is a LEGACY_GWC record, not an FLKC token.

## License

MIT
