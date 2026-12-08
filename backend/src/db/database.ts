/**
 * FolkCompute — SQLite Persistence Layer
 * ==========================================
 * Durable task and result store. better-sqlite3 is synchronous.
 *
 * Database file: DB_PATH (default: backend/data/flkc.db).
 * dotenv is loaded here, before the path is read, because this module is
 * imported before index.ts reaches its own dotenv.config() call.
 */

import Database, { Database as BetterDatabase, Statement } from 'better-sqlite3';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { normalizeWallet } from '../utils/wallet';

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '../../data/flkc.db');

const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const db: BetterDatabase = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

db.exec(`
  CREATE TABLE IF NOT EXISTS tasks (
    id          TEXT PRIMARY KEY,
    payload     TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'pending',  -- pending | assigned | completed
    assigned_at INTEGER,
    created_at  INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS results (
    id               TEXT NOT NULL,
    worker           TEXT NOT NULL,
    hash             TEXT NOT NULL,
    signature        TEXT NOT NULL,
    valid_signature  INTEGER NOT NULL DEFAULT 0,
    metrics          TEXT,
    config           TEXT,
    received_at      INTEGER NOT NULL DEFAULT (unixepoch()),
    reward_epoch     INTEGER,
    rewarded_at      INTEGER,
    reward_eligible  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (id, worker)
  );

  CREATE INDEX IF NOT EXISTS idx_tasks_status    ON tasks(status);
  CREATE INDEX IF NOT EXISTS idx_results_worker  ON results(worker);
  CREATE INDEX IF NOT EXISTS idx_results_valid   ON results(valid_signature);
  CREATE INDEX IF NOT EXISTS idx_results_unpaid  ON results(reward_eligible, reward_epoch);
`);

interface LegacyResultRow {
  id: string;
  worker: string;
  hash: string;
  signature: string;
  valid_signature: number;
  metrics: string | null;
  config: string | null;
  received_at: number | null;
  reward_epoch?: number | null;
  rewarded_at?: number | null;
  reward_eligible?: number | null;
}

function tableColumns(database: BetterDatabase, table: string): Set<string> {
  const rows = database.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return new Set(rows.map((row) => row.name));
}

function preferResult(a: LegacyResultRow, b: LegacyResultRow): LegacyResultRow {
  const aPaid = a.reward_epoch !== null && a.reward_epoch !== undefined;
  const bPaid = b.reward_epoch !== null && b.reward_epoch !== undefined;
  if (aPaid !== bPaid) return aPaid ? a : b;
  if ((a.valid_signature === 1) !== (b.valid_signature === 1)) {
    return a.valid_signature === 1 ? a : b;
  }
  return (a.received_at ?? 0) <= (b.received_at ?? 0) ? a : b;
}

/**
 * Upgrade an existing results table:
 * - add reward_epoch / rewarded_at / reward_eligible (unpaid marker and pay bit)
 * - rewrite workers to EIP-55 checksum and collapse case-variant duplicates
 *
 * Historical rows are NOT marked reward_eligible. They were accepted under a
 * forgeable check. An operator who wants to pay a specific backlog once can run:
 *   UPDATE results SET reward_eligible = 1 WHERE valid_signature = 1 AND reward_epoch IS NULL;
 * The next epoch then includes those rows once and sets reward_epoch.
 */
export function migrateResultsSchema(database: BetterDatabase): void {
  const exists = database
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'results'`)
    .get();
  if (!exists) return;

  const cols = tableColumns(database, 'results');
  const needsColumns = !cols.has('reward_epoch') || !cols.has('rewarded_at') || !cols.has('reward_eligible');
  const workers = database.prepare(`SELECT DISTINCT worker FROM results`).all() as { worker: string }[];
  const needsNormalize = workers.some((row) => {
    const canonical = normalizeWallet(row.worker);
    return canonical !== null && canonical !== row.worker;
  });

  if (!needsColumns && !needsNormalize) {
    database.exec(`CREATE INDEX IF NOT EXISTS idx_results_unpaid ON results(reward_eligible, reward_epoch)`);
    return;
  }

  const hadEligible = cols.has('reward_eligible');
  const rows = database.prepare(`SELECT * FROM results`).all() as LegacyResultRow[];
  const grouped = new Map<string, LegacyResultRow>();

  for (const row of rows) {
    const canonical = normalizeWallet(row.worker);
    const key = canonical ? `${row.id}\0${canonical}` : `invalid\0${row.id}\0${row.worker}`;
    const stored: LegacyResultRow = canonical ? { ...row, worker: canonical } : row;
    const previous = grouped.get(key);
    grouped.set(key, previous ? preferResult(previous, stored) : stored);
  }

  const rebuild = database.transaction(() => {
    database.exec(`
      CREATE TABLE results_next (
        id               TEXT NOT NULL,
        worker           TEXT NOT NULL,
        hash             TEXT NOT NULL,
        signature        TEXT NOT NULL,
        valid_signature  INTEGER NOT NULL DEFAULT 0,
        metrics          TEXT,
        config           TEXT,
        received_at      INTEGER NOT NULL DEFAULT (unixepoch()),
        reward_epoch     INTEGER,
        rewarded_at      INTEGER,
        reward_eligible  INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (id, worker)
      )
    `);
    const insert = database.prepare(`
      INSERT INTO results_next
        (id, worker, hash, signature, valid_signature, metrics, config, received_at,
         reward_epoch, rewarded_at, reward_eligible)
      VALUES
        (@id, @worker, @hash, @signature, @valid_signature, @metrics, @config, @received_at,
         @reward_epoch, @rewarded_at, @reward_eligible)
    `);

    for (const row of grouped.values()) {
      const canonical = normalizeWallet(row.worker);
      const eligible = canonical && hadEligible ? (row.reward_eligible ?? 0) : 0;
      insert.run({
        id: row.id,
        worker: canonical ?? row.worker,
        hash: row.hash,
        signature: row.signature,
        valid_signature: row.valid_signature ?? 0,
        metrics: row.metrics ?? null,
        config: row.config ?? null,
        received_at: row.received_at ?? Math.floor(Date.now() / 1000),
        reward_epoch: row.reward_epoch ?? null,
        rewarded_at: row.rewarded_at ?? null,
        reward_eligible: eligible,
      });
    }

    database.exec(`DROP TABLE results`);
    database.exec(`ALTER TABLE results_next RENAME TO results`);
    database.exec(`CREATE INDEX IF NOT EXISTS idx_results_worker ON results(worker)`);
    database.exec(`CREATE INDEX IF NOT EXISTS idx_results_valid ON results(valid_signature)`);
    database.exec(`CREATE INDEX IF NOT EXISTS idx_results_unpaid ON results(reward_eligible, reward_epoch)`);
  });

  rebuild();
}

migrateResultsSchema(db);

const RESULT_COLUMNS = `id, worker, hash, signature, valid_signature, metrics, config, received_at, reward_eligible, reward_epoch`;

// ---------------------------------------------------------------------------
// Prepared statements
// ---------------------------------------------------------------------------

export const stmts: Record<string, Statement> = {
  insertTask: db.prepare(
    `INSERT INTO tasks (id, payload, status) VALUES (@id, @payload, 'pending')`
  ),
  fetchNextTask: db.prepare(
    `UPDATE tasks SET status = 'assigned', assigned_at = unixepoch()
     WHERE id = (
       SELECT id FROM tasks WHERE status = 'pending' ORDER BY created_at ASC LIMIT 1
     )
     RETURNING id, payload, assigned_at`
  ),
  getTaskById: db.prepare(
    `SELECT id, payload, assigned_at FROM tasks WHERE id = ?`
  ),
  markTaskCompleted: db.prepare(
    `UPDATE tasks SET status = 'completed' WHERE id = ?`
  ),
  getQueueLength: db.prepare(
    `SELECT COUNT(*) as count FROM tasks WHERE status = 'pending'`
  ),
  requeueStuckTasks: db.prepare(
    `UPDATE tasks SET status = 'pending', assigned_at = NULL
     WHERE status = 'assigned' AND assigned_at < unixepoch() - 600`
  ),

  insertResult: db.prepare(
    `INSERT INTO results
       (id, worker, hash, signature, valid_signature, metrics, config, reward_eligible, received_at)
     VALUES
       (@id, @worker, @hash, @signature, @valid_signature, @metrics, @config, @reward_eligible, unixepoch())`
  ),
  getResultByTaskWorker: db.prepare(
    `SELECT ${RESULT_COLUMNS} FROM results WHERE id = ? AND worker = ?`
  ),
  getAllResults: db.prepare(
    `SELECT ${RESULT_COLUMNS} FROM results ORDER BY received_at DESC`
  ),
  getResultsByWorker: db.prepare(
    `SELECT ${RESULT_COLUMNS} FROM results WHERE LOWER(worker) = LOWER(?) ORDER BY received_at DESC`
  ),
  getTotalResults: db.prepare(
    `SELECT COUNT(*) as count FROM results`
  ),
  getValidResults: db.prepare(
    `SELECT COUNT(*) as count FROM results WHERE valid_signature = 1`
  ),
  getUniqueWorkers: db.prepare(
    `SELECT COUNT(DISTINCT LOWER(worker)) as count FROM results`
  ),
};

function parseJson(raw: unknown): any {
  if (typeof raw !== 'string' || raw.length === 0) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function deserializeResult(row: any) {
  return {
    id: row.id,
    worker: row.worker,
    hash: row.hash,
    signature: row.signature,
    validSignature: row.valid_signature === 1,
    rewardEligible: row.reward_eligible === 1,
    rewardEpoch: row.reward_epoch === null || row.reward_epoch === undefined ? null : row.reward_epoch,
    metrics: parseJson(row.metrics),
    config: parseJson(row.config),
    receivedAt: row.received_at * 1000,
  };
}

export default db;
