# Storage layouts

Baselines captured from the deployed GreenWaveCoin (LEGACY_GWC) contracts have moved to [`legacy/gwc/storage-layouts`](../legacy/gwc/storage-layouts).

`scripts/validate-storage-layout.ts` writes new FolkCompute reports into this directory when it is run locally. It does not contact mainnet or testnet by itself, and it must not be aimed at the legacy proxies.
