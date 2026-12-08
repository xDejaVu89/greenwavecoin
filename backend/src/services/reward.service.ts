/**
 * FolkCompute — Reward Distribution Service
 * =============================================
 * Each epoch pays reward_eligible results that have not been paid yet, exactly once.
 * Amounts are integer wei. A bad wallet or a broken metrics blob is skipped or
 * clamped; it does not abort the epoch.
 *
 * reward_eligible is set by the submission routes. Self-reported results stay
 * ineligible unless ENABLE_SELF_REPORTED_REWARDS=true. Rows already in the
 * database are not backfilled.
 *
 * Formula (integer, truncation toward zero):
 *   amountWei = FLKC_PER_TASK * tasks
 *             + FLKC_ACCURACY_MULTIPLIER * totalAccuracyPpm / 1_000_000
 * Accuracy is clamped to 0..1 before it is converted to parts per million.
 */

import { ethers } from 'ethers';
import { MerkleTree } from 'merkletreejs';
import { db } from '../db/database';
import { normalizeWallet } from '../utils/wallet';
import {
  ACCURACY_PPM_SCALE,
  accuracyPpmFromMetricsJson,
  formatWei,
  taskRewardWei,
} from '../utils/reward-math';

db.exec(`
  CREATE TABLE IF NOT EXISTS reward_epochs (
    epoch         INTEGER PRIMARY KEY,
    merkle_root   TEXT NOT NULL,
    total_flkc     TEXT NOT NULL,   -- wei, decimal string
    claim_count   INTEGER NOT NULL,
    status        TEXT NOT NULL DEFAULT 'pending', -- pending | published | failed
    tx_hash       TEXT,
    created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
    published_at  INTEGER
  );

  CREATE TABLE IF NOT EXISTS reward_claims (
    epoch         INTEGER NOT NULL,
    claim_index   INTEGER NOT NULL,
    wallet        TEXT NOT NULL,
    amount_wei    TEXT NOT NULL,
    proof         TEXT NOT NULL,
    claimed       INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (epoch, claim_index),
    FOREIGN KEY (epoch) REFERENCES reward_epochs(epoch)
  );

  CREATE INDEX IF NOT EXISTS idx_claims_wallet ON reward_claims(wallet);
  CREATE INDEX IF NOT EXISTS idx_claims_epoch  ON reward_claims(epoch);
`);

const stmts = {
  insertEpoch: db.prepare(
    `INSERT INTO reward_epochs (epoch, merkle_root, total_flkc, claim_count, status)
     VALUES (@epoch, @merkle_root, @total_flkc, @claim_count, 'pending')`
  ),
  updateEpochPublished: db.prepare(
    `UPDATE reward_epochs SET status = 'published', tx_hash = @tx_hash,
     published_at = unixepoch() WHERE epoch = @epoch`
  ),
  updateEpochFailed: db.prepare(
    `UPDATE reward_epochs SET status = 'failed' WHERE epoch = @epoch`
  ),
  insertClaim: db.prepare(
    `INSERT INTO reward_claims
       (epoch, claim_index, wallet, amount_wei, proof)
     VALUES (@epoch, @claim_index, @wallet, @amount_wei, @proof)`
  ),
  getClaimsByWallet: db.prepare(
    `SELECT rc.epoch, rc.claim_index, rc.wallet, rc.amount_wei, rc.proof, rc.claimed,
            re.merkle_root, re.status as epoch_status, re.tx_hash
     FROM reward_claims rc
     JOIN reward_epochs re ON rc.epoch = re.epoch
     WHERE LOWER(rc.wallet) = LOWER(?)
     ORDER BY rc.epoch DESC`
  ),
  getLatestEpoch: db.prepare(
    `SELECT MAX(epoch) as max_epoch FROM reward_epochs`
  ),
  getEpoch: db.prepare(
    `SELECT * FROM reward_epochs WHERE epoch = ?`
  ),
  markClaimed: db.prepare(
    `UPDATE reward_claims SET claimed = 1 WHERE epoch = ? AND LOWER(wallet) = LOWER(?)`
  ),
  markResultPaid: db.prepare(
    `UPDATE results SET reward_epoch = ?, rewarded_at = unixepoch()
     WHERE rowid = ? AND reward_epoch IS NULL`
  ),
};

export interface WorkerReward {
  wallet: string;
  tasksCompleted: number;
  totalAccuracyPpm: bigint;
  amountWei: bigint;
  /** Display only. Payouts use amountWei. */
  amountFlkc: string;
  rowIds: number[];
}

export interface EpochResult {
  epoch: number;
  merkleRoot: string;
  totalWei: bigint;
  /** Display only. The stored epoch total is totalWei. */
  totalFlkc: string;
  claims: WorkerReward[];
}

interface UnpaidRow {
  rowid: number;
  id: string;
  worker: string;
  metrics: string | null;
}

function hashLeaf(index: number, wallet: string, amountWei: bigint): Buffer {
  const encoded = ethers.solidityPacked(
    ['uint256', 'address', 'uint256'],
    [index, wallet, amountWei]
  );
  return Buffer.from(ethers.keccak256(encoded).slice(2), 'hex');
}

function loadUnpaidRows(sinceTimestamp?: number, untilTimestamp?: number): UnpaidRow[] {
  let query = `
    SELECT rowid, id, worker, metrics
    FROM results
    WHERE reward_eligible = 1 AND reward_epoch IS NULL
  `;
  const params: number[] = [];
  if (sinceTimestamp) {
    query += ` AND received_at >= ?`;
    params.push(Math.floor(sinceTimestamp / 1000));
  }
  if (untilTimestamp) {
    query += ` AND received_at < ?`;
    params.push(Math.floor(untilTimestamp / 1000));
  }
  query += ` ORDER BY received_at ASC, rowid ASC`;
  return db.prepare(query).all(...params) as UnpaidRow[];
}

/**
 * Unpaid, reward-eligible credit, deduped per task id + checksum wallet.
 * Invalid wallets are omitted. Malformed metrics count as accuracy 0.
 * This function does not mark rows paid.
 */
export function calculateRewards(
  sinceTimestamp?: number,
  untilTimestamp?: number
): WorkerReward[] {
  const rows = loadUnpaidRows(sinceTimestamp, untilTimestamp);
  const buckets = new Map<string, {
    wallet: string;
    tasks: number;
    totalPpm: bigint;
    rowIds: number[];
    seenTasks: Set<string>;
  }>();
  let skippedWallets = 0;

  for (const row of rows) {
    const wallet = normalizeWallet(row.worker);
    if (!wallet) {
      skippedWallets += 1;
      continue;
    }
    let bucket = buckets.get(wallet);
    if (!bucket) {
      bucket = { wallet, tasks: 0, totalPpm: 0n, rowIds: [], seenTasks: new Set() };
      buckets.set(wallet, bucket);
    }
    bucket.rowIds.push(row.rowid);
    const taskKey = String(row.id);
    if (bucket.seenTasks.has(taskKey)) continue;
    bucket.seenTasks.add(taskKey);
    bucket.tasks += 1;
    bucket.totalPpm += accuracyPpmFromMetricsJson(row.metrics);
    if (bucket.totalPpm > ACCURACY_PPM_SCALE * BigInt(bucket.tasks)) {
      bucket.totalPpm = ACCURACY_PPM_SCALE * BigInt(bucket.tasks);
    }
  }

  if (skippedWallets > 0) {
    console.warn(`[REWARD] Skipped ${skippedWallets} unpaid row(s) with wallets that are not valid addresses`);
  }

  const rewards: WorkerReward[] = [];
  for (const bucket of buckets.values()) {
    const amountWei = taskRewardWei(bucket.tasks, bucket.totalPpm);
    rewards.push({
      wallet: bucket.wallet,
      tasksCompleted: bucket.tasks,
      totalAccuracyPpm: bucket.totalPpm,
      amountWei,
      amountFlkc: formatWei(amountWei),
      rowIds: bucket.rowIds,
    });
  }

  rewards.sort((a, b) => {
    if (a.amountWei === b.amountWei) return a.wallet.localeCompare(b.wallet);
    return a.amountWei > b.amountWei ? -1 : 1;
  });
  return rewards;
}

export function buildMerkleTree(rewards: WorkerReward[]): {
  tree: MerkleTree;
  root: string;
  leaves: Buffer[];
} {
  const leaves = rewards.map((reward, index) => hashLeaf(index, reward.wallet, reward.amountWei));
  const tree = new MerkleTree(leaves, (data: Buffer) =>
    Buffer.from(ethers.keccak256(data).slice(2), 'hex'), { sort: true }
  );
  const root = '0x' + tree.getRoot().toString('hex');
  return { tree, root, leaves };
}

/**
 * Finalise an epoch inside one transaction: read unpaid credit, store the tree,
 * then set reward_epoch on every row that was included (including case-duplicates).
 */
export function finaliseEpoch(
  epoch: number,
  sinceTimestamp?: number,
  untilTimestamp?: number
): EpochResult {
  const insertAll = db.transaction(() => {
    const existing = stmts.getEpoch.get(epoch) as { status?: string } | undefined;
    if (existing) {
      throw new Error(`Epoch ${epoch} already exists with status: ${existing.status}`);
    }

    const rewards = calculateRewards(sinceTimestamp, untilTimestamp);
    if (rewards.length === 0) {
      throw new Error('No valid results to reward in this epoch');
    }

    const { tree, root, leaves } = buildMerkleTree(rewards);
    const totalWei = rewards.reduce((sum, reward) => sum + reward.amountWei, 0n);

    stmts.insertEpoch.run({
      epoch,
      merkle_root: root,
      total_flkc: totalWei.toString(),
      claim_count: rewards.length,
    });

    rewards.forEach((reward, index) => {
      const proof = tree.getHexProof(leaves[index]);
      stmts.insertClaim.run({
        epoch,
        claim_index: index,
        wallet: reward.wallet,
        amount_wei: reward.amountWei.toString(),
        proof: JSON.stringify(proof),
      });
      for (const rowId of reward.rowIds) {
        stmts.markResultPaid.run(epoch, rowId);
      }
    });

    return {
      epoch,
      merkleRoot: root,
      totalWei,
      totalFlkc: formatWei(totalWei),
      claims: rewards,
    };
  });

  return insertAll();
}

export function markEpochPublished(epoch: number, txHash: string): void {
  stmts.updateEpochPublished.run({ epoch, tx_hash: txHash });
}

export function markEpochFailed(epoch: number): void {
  stmts.updateEpochFailed.run(epoch);
}

/**
 * Record that a wallet's claim for an epoch has been claimed.
 * Returns the number of rows updated (0 when the claim does not exist).
 */
export function markRewardClaimed(epoch: number, wallet: string): number {
  const normalized = normalizeWallet(wallet);
  if (!normalized) {
    throw new Error('wallet must be a valid Ethereum address');
  }
  const info = stmts.markClaimed.run(epoch, normalized);
  return info.changes;
}

export function getClaimsForWallet(wallet: string) {
  const rows = stmts.getClaimsByWallet.all(wallet) as any[];
  return rows.map(row => ({
    epoch: row.epoch,
    index: row.claim_index,
    wallet: row.wallet,
    amountWei: row.amount_wei as string,
    amountFlkc: formatWei(BigInt(row.amount_wei)),
    proof: JSON.parse(row.proof),
    claimed: row.claimed === 1,
    epochStatus: row.epoch_status,
    merkleRoot: row.merkle_root,
    txHash: row.tx_hash,
  }));
}

export function getNextEpoch(): number {
  const row = stmts.getLatestEpoch.get() as { max_epoch?: number | null } | undefined;
  return (row?.max_epoch ?? -1) + 1;
}
