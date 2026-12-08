import request from 'supertest';
import Database from 'better-sqlite3';
import { ethers } from 'ethers';
import app from '../src/index';
import { db, migrateResultsSchema } from '../src/db/database';
import { calculateRewards, finaliseEpoch, getClaimsForWallet, getNextEpoch } from '../src/services/reward.service';
import { canonicalResultHash } from '../src/utils/result-hash';
import { secretsMatch } from '../src/middleware/auth';

const ADMIN = 'test-admin-key';
const WORKER = 'test-worker-key';

const WALLET_A = ethers.getAddress('0x' + 'ab'.repeat(20));
const WALLET_B = ethers.getAddress('0x' + 'cd'.repeat(20));

function insertResult(opts: {
  id: string;
  worker: string;
  eligible?: number;
  accuracy?: number;
  metrics?: string | null;
  valid?: number;
}): void {
  const metrics = opts.metrics === undefined
    ? JSON.stringify({ accuracy: opts.accuracy ?? 1 })
    : opts.metrics;
  db.prepare(`
    INSERT INTO results (id, worker, hash, signature, valid_signature, metrics, reward_eligible)
    VALUES (?, ?, 'hash', 'sig', ?, ?, ?)
  `).run(opts.id, opts.worker, opts.valid ?? 1, metrics, opts.eligible ?? 1);
}

describe('epoch accounting', () => {
  beforeEach(() => {
    process.env.ADMIN_API_KEY = ADMIN;
    process.env.WORKER_API_KEY = WORKER;
    process.env.FLKC_PER_TASK = '1';
    process.env.FLKC_ACCURACY_MULTIPLIER = '0.5';
  });

  it('pays each unpaid eligible result once, in wei, and ignores later epochs', () => {
    insertResult({ id: 't1', worker: WALLET_A, accuracy: 1 });
    insertResult({ id: 't2', worker: WALLET_A, accuracy: 1 });
    insertResult({ id: 't3', worker: WALLET_B, accuracy: 0 });

    const first = finaliseEpoch(getNextEpoch());
    expect(first.claims).toHaveLength(2);
    const paidA = first.claims.find((claim) => claim.wallet === WALLET_A);
    const paidB = first.claims.find((claim) => claim.wallet === WALLET_B);
    // 2 tasks at accuracy 1: 2 * 1 FLKC + 2 * 0.5 FLKC = 3 FLKC
    expect(paidA?.amountWei).toBe(3n * 10n ** 18n);
    expect(paidA?.tasksCompleted).toBe(2);
    // accuracy 0: base only
    expect(paidB?.amountWei).toBe(10n ** 18n);
    expect(first.totalWei).toBe(4n * 10n ** 18n);

    expect(calculateRewards()).toHaveLength(0);
    expect(() => finaliseEpoch(getNextEpoch())).toThrow(/No valid results/);

    insertResult({ id: 't4', worker: WALLET_A, accuracy: 0 });
    const second = finaliseEpoch(getNextEpoch());
    expect(second.claims).toHaveLength(1);
    expect(second.claims[0].amountWei).toBe(10n ** 18n);
    expect(second.claims[0].tasksCompleted).toBe(1);

    const epoch0 = db.prepare(`SELECT amount_wei FROM reward_claims WHERE epoch = 0 AND wallet = ?`).get(WALLET_A) as { amount_wei: string };
    expect(epoch0.amount_wei).toBe((3n * 10n ** 18n).toString());
  });

  it('uses integer math for fractional accuracy', () => {
    insertResult({ id: 'a', worker: WALLET_A, accuracy: 0.1 });
    insertResult({ id: 'b', worker: WALLET_A, accuracy: 0.1 });
    insertResult({ id: 'c', worker: WALLET_A, accuracy: 0.1 });
    const [reward] = calculateRewards();
    // each task: 1 FLKC + 0.5 * 0.1 FLKC = 1.05 FLKC; three tasks = 3.15 FLKC
    expect(reward.amountWei).toBe(3150000000000000000n);
  });

  it('dedupes the same task and wallet, including case variants', () => {
    const lower = WALLET_A.toLowerCase();
    insertResult({ id: 'same', worker: lower, accuracy: 1 });
    insertResult({ id: 'same', worker: WALLET_A, accuracy: 1 });
    insertResult({ id: 'other', worker: lower, accuracy: 0 });

    const rewards = calculateRewards();
    expect(rewards).toHaveLength(1);
    expect(rewards[0].wallet).toBe(WALLET_A);
    expect(rewards[0].tasksCompleted).toBe(2);
    // one accuracy-1 task and one accuracy-0 task, not three
    expect(rewards[0].amountWei).toBe(10n ** 18n + 15n * 10n ** 17n);

    finaliseEpoch(0);
    const unpaid = db.prepare(`SELECT COUNT(*) as count FROM results WHERE reward_epoch IS NULL`).get() as { count: number };
    expect(unpaid.count).toBe(0);
    expect(calculateRewards()).toHaveLength(0);
  });

  it('clamps absurd accuracy and skips rows that cannot be paid', () => {
    insertResult({ id: 'huge', worker: WALLET_A, accuracy: 1e9 });
    insertResult({ id: 'bad-json', worker: WALLET_A, metrics: '{', accuracy: 0 });
    insertResult({ id: 'bad-wallet', worker: 'not-an-address', accuracy: 1 });
    insertResult({ id: 'fine', worker: WALLET_B, accuracy: 1 });

    const epoch = finaliseEpoch(0);
    expect(epoch.claims.map((claim) => claim.wallet).sort()).toEqual([WALLET_A, WALLET_B].sort());
    const paidA = epoch.claims.find((claim) => claim.wallet === WALLET_A);
    // huge accuracy counts as 1.0, broken JSON counts as 0. Two tasks: 1.5 + 1 = 2.5 FLKC
    expect(paidA?.tasksCompleted).toBe(2);
    expect(paidA?.amountWei).toBe(25n * 10n ** 17n);
    expect(epoch.claims.find((claim) => claim.wallet === WALLET_B)?.amountWei).toBe(15n * 10n ** 17n);

    const skipped = db.prepare(`SELECT reward_epoch FROM results WHERE id = 'bad-wallet'`).get() as { reward_epoch: number | null };
    expect(skipped.reward_epoch).toBeNull();
  });

  it('tracks claimed status and stops serving a proof after it is marked', async () => {
    insertResult({ id: 't1', worker: WALLET_A, accuracy: 1 });
    finaliseEpoch(0);
    db.prepare(`UPDATE reward_epochs SET status = 'published' WHERE epoch = 0`).run();

    expect(getClaimsForWallet(WALLET_A)[0].claimed).toBe(false);
    const proof = await request(app).get('/api/rewards/proof').query({ wallet: WALLET_A.toLowerCase() });
    expect(proof.status).toBe(200);
    expect(proof.body.cumulativeAmount).toBe((15n * 10n ** 17n).toString());

    const unmarked = await request(app)
      .post('/api/rewards/mark-claimed')
      .send({ epoch: 0, wallet: WALLET_A });
    expect(unmarked.status).toBe(401);

    const marked = await request(app)
      .post('/api/rewards/mark-claimed')
      .set('Authorization', `Bearer ${ADMIN}`)
      .send({ epoch: 0, wallet: WALLET_A.toLowerCase() });
    expect(marked.status).toBe(200);
    expect(marked.body.claimed).toBe(true);

    const again = await request(app).get('/api/rewards/proof').query({ wallet: WALLET_A });
    expect(again.status).toBe(404);
    const listed = await request(app).get(`/api/rewards/${WALLET_A}`);
    expect(listed.body.claims[0].claimed).toBe(true);
    expect(listed.body.totalPendingFlkc).toBe('0.000000');
  });

  it('does not pay self-reported results unless the flag is on, and bounds accuracy', async () => {
    const created = await request(app)
      .post('/api/tasks/create')
      .set('X-API-Key', ADMIN)
      .send({ payload: JSON.stringify({ layers: [8], learning_rate: 0.001, dataset_seed: 7 }) });
    expect(created.status).toBe(200);
    const task = created.body.task;
    const config = JSON.parse(task.payload);
    const metrics = {
      accuracy: 0.25,
      final_loss: 0.4,
      training_time_seconds: 3,
      param_count: 12,
      epochs_completed: 1,
    };

    const tooBig = await request(app)
      .post('/api/ai/tasks/submit')
      .set('X-API-Key', WORKER)
      .send({ taskId: task.id, wallet: WALLET_A, metrics: { ...metrics, accuracy: 1e9 }, resultHash: 'abc' });
    expect(tooBig.status).toBe(400);

    const badWallet = await request(app)
      .post('/api/results')
      .set('Authorization', `Bearer ${WORKER}`)
      .send({
        id: task.id,
        worker: '0x1234',
        hash: '0x' + 'ab'.repeat(32),
        signature: '0x' + '11'.repeat(65),
        metrics,
        config,
      });
    expect(badWallet.status).toBe(400);

    const brokenChecksum = breakChecksum(WALLET_A);
    const badChecksum = await request(app)
      .post('/api/results')
      .set('Authorization', `Bearer ${WORKER}`)
      .send({
        id: task.id,
        worker: brokenChecksum,
        hash: '0x' + 'ab'.repeat(32),
        signature: '0x' + '11'.repeat(65),
        metrics,
        config,
      });
    expect(badChecksum.status).toBe(400);

    const hash = canonicalResultHash(task.id, config, metrics);
    const stored = await request(app)
      .post('/api/results')
      .set('X-API-Key', WORKER)
      .send({
        id: task.id,
        worker: WALLET_A.toLowerCase(),
        hash,
        signature: '0x' + '00'.repeat(65),
        metrics,
        config,
      });
    expect(stored.status).toBe(200);
    expect(stored.body.validSignature).toBe(true);
    expect(stored.body.rewardEligible).toBe(false);
    expect(stored.body.rewardNote).toMatch(/ENABLE_SELF_REPORTED_REWARDS/);

    const row = db.prepare(`SELECT worker, reward_eligible FROM results WHERE id = ?`).get(task.id) as { worker: string; reward_eligible: number };
    expect(row.worker).toBe(WALLET_A);
    expect(row.reward_eligible).toBe(0);

    const blocked = await request(app)
      .post('/api/rewards/finalise-epoch')
      .set('Authorization', `Bearer ${ADMIN}`)
      .send({});
    expect(blocked.status).toBe(400);

    const mismatched = await request(app)
      .post('/api/tasks/create')
      .set('X-API-Key', ADMIN)
      .send({ payload: JSON.stringify({ layers: [4] }) });
    const other = mismatched.body.task;
    const otherConfig = { layers: [99], injected: true };
    const otherMetrics = { ...metrics, accuracy: 1 };
    const otherHash = canonicalResultHash(other.id, otherConfig, otherMetrics);
    const forged = await request(app)
      .post('/api/results')
      .set('X-API-Key', WORKER)
      .send({
        id: other.id,
        worker: WALLET_B,
        hash: otherHash,
        signature: '0x' + '00'.repeat(65),
        metrics: otherMetrics,
        config: otherConfig,
      });
    expect(forged.body.validSignature).toBe(false);
    expect(forged.body.rewardEligible).toBe(false);

    process.env.ENABLE_SELF_REPORTED_REWARDS = 'true';
    const third = await request(app)
      .post('/api/tasks/create')
      .set('X-API-Key', ADMIN)
      .send({ payload: JSON.stringify({ layers: [2], dataset_seed: 1 }) });
    const payableTask = third.body.task;
    const payableConfig = JSON.parse(payableTask.payload);
    const payableMetrics = { ...metrics, accuracy: 1 };
    const payableHash = canonicalResultHash(payableTask.id, payableConfig, payableMetrics);
    const payable = await request(app)
      .post('/api/results')
      .set('X-API-Key', WORKER)
      .send({
        id: payableTask.id,
        worker: WALLET_B,
        hash: payableHash,
        signature: '0x' + '00'.repeat(65),
        metrics: payableMetrics,
        config: payableConfig,
      });
    expect(payable.body.rewardEligible).toBe(true);

    const duplicate = await request(app)
      .post('/api/results')
      .set('X-API-Key', WORKER)
      .send({
        id: payableTask.id,
        worker: WALLET_B.toLowerCase(),
        hash: payableHash,
        signature: '0x' + '00'.repeat(65),
        metrics: { ...payableMetrics, accuracy: 1 },
        config: payableConfig,
      });
    expect(duplicate.body.duplicate).toBe(true);

    const epoch = await request(app)
      .post('/api/rewards/finalise-epoch')
      .set('Authorization', `Bearer ${ADMIN}`)
      .send({});
    expect(epoch.status).toBe(200);
    expect(epoch.body.claimCount).toBe(1);
    expect(epoch.body.totalWei).toBe((15n * 10n ** 17n).toString());

    const second = await request(app)
      .post('/api/rewards/finalise-epoch')
      .set('Authorization', `Bearer ${ADMIN}`)
      .send({});
    expect(second.status).toBe(400);
  });
});

describe('results schema migration', () => {
  it('collapses case-variant wallets on an existing database and does not backfill eligibility', () => {
    const memory = new Database(':memory:');
    memory.exec(`
      CREATE TABLE results (
        id TEXT NOT NULL,
        worker TEXT NOT NULL,
        hash TEXT NOT NULL,
        signature TEXT NOT NULL,
        valid_signature INTEGER NOT NULL DEFAULT 0,
        metrics TEXT,
        config TEXT,
        received_at INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (id, worker)
      )
    `);
    const lower = WALLET_A.toLowerCase();
    const insert = memory.prepare(`
      INSERT INTO results (id, worker, hash, signature, valid_signature, metrics, received_at)
      VALUES (?, ?, 'h', 's', 1, '{"accuracy":1}', ?)
    `);
    insert.run('task-1', lower, 10);
    insert.run('task-1', WALLET_A, 20);
    insert.run('task-2', 'not-a-wallet', 30);

    migrateResultsSchema(memory);

    const rows = memory.prepare(`SELECT id, worker, reward_eligible, reward_epoch FROM results ORDER BY id`).all() as {
      id: string;
      worker: string;
      reward_eligible: number;
      reward_epoch: number | null;
    }[];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: 'task-1', worker: WALLET_A, reward_eligible: 0, reward_epoch: null });
    expect(rows[1].worker).toBe('not-a-wallet');
    expect(rows[1].reward_eligible).toBe(0);

    memory.prepare(`UPDATE results SET reward_eligible = 1 WHERE id = 'task-1'`).run();
    migrateResultsSchema(memory);
    const again = memory.prepare(`SELECT worker, reward_eligible FROM results WHERE id = 'task-1'`).get() as {
      worker: string;
      reward_eligible: number;
    };
    expect(again.worker).toBe(WALLET_A);
    expect(again.reward_eligible).toBe(1);
    memory.close();
  });
});

describe('secretsMatch', () => {
  it('accepts equal secrets and rejects different lengths and contents', () => {
    expect(secretsMatch('expected-worker', 'expected-worker')).toBe(true);
    expect(secretsMatch('expected-worker', 'expected-workeR')).toBe(false);
    expect(secretsMatch('short', 'expected-worker')).toBe(false);
    expect(secretsMatch('', 'expected-worker')).toBe(false);
  });
});

function breakChecksum(address: string): string {
  const chars = address.split('');
  for (let i = 2; i < chars.length; i += 1) {
    const char = chars[i];
    if (char.toLowerCase() !== char.toUpperCase()) {
      chars[i] = char === char.toLowerCase() ? char.toUpperCase() : char.toLowerCase();
      return chars.join('');
    }
  }
  throw new Error('address had no letters to flip');
}
