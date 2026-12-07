# LEGACY_GWC — retired GreenWaveCoin records

These files are historical records of **GreenWaveCoin (GWC / GWV)**, the previous project. They are **not** FolkCompute (FLKC) deployments, domains, or operating procedures.

FolkCompute is a fair-launch rename. The token is not deployed. Nothing in this folder should be copied into new configs as if a FolkCompute contract already existed.

## What is here

| Path | What it is |
| --- | --- |
| `openzeppelin/` | OpenZeppelin upgrades manifests for the deployed GWC proxies (Polygon, Sepolia, Amoy). Contract names inside are the names that were actually deployed. |
| `deployments/` | Deployment JSON written by the old scripts, including recorded addresses. |
| `storage-layouts/` | Storage layout snapshots of the deployed GWC token and staking contracts. |
| `monitoring/` | Old monitor metric dumps. |
| `rehearsals/` | Old upgrade-rehearsal logs. |
| `backups/` | Snapshots of the pre-rebrand Solidity sources. |
| `docs/` | Archived write-ups that describe GreenWaveCoin as launched, audited, multisig-controlled, or covered by a funded bug bounty. Those processes were not in place. Do not treat them as FolkCompute policy. |

## Recorded addresses (legacy only)

Polygon record in `deployments/polygon-mainnet.json`:

- Token `0x7709cD433dCCf28467d2c9084f4d4db89f3E87B2`
- Staking `0xc7E3F6Ea546253567FCBDBFA8c4047cF1775b23B`
- Timelock `0xc1f49e9A38C62a643eAEDade01578727be2Ee61b`

Amoy record in `deployments/amoy-20251110140958.json`:

- Token proxy `0x6D938b4C48300A29905FBa272cCdC1207538865f`
- Token implementation `0x073fD9101DD307c94b3b649481aAa9Ba3C8CfcF5`
- Reward escrow `0x2F3F050Ba9701c18E852011258fe6FF858BC0ED0`

Other addresses appear in the OpenZeppelin manifests and in the archived docs (including a README badge that pointed at `0x74e4F6597095d0807b77D7080E93B77331513585`). They stay here as historical records. They are not FolkCompute.

## Live legacy host

The old coordinator host `api.greenwavecoin.com` belonged to GreenWaveCoin. FolkCompute placeholders are `folkcompute.com` and `api.folkcompute.com` and are not this host.

The GitHub repository slug is still `xDejaVu89/greenwavecoin` until it is renamed. That URL is the real git remote, not a FolkCompute domain.
