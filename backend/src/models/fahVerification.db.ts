import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { FAHVerification } from './fahVerification.model';

const dbPath = process.env.FAH_DB_PATH
  || path.join(
    process.env.DB_PATH ? path.dirname(process.env.DB_PATH) : path.join(__dirname, '../../data'),
    'fah_verifications.db'
  );
const fahDir = path.dirname(dbPath);
if (!fs.existsSync(fahDir)) {
  fs.mkdirSync(fahDir, { recursive: true });
}
const db = new Database(dbPath);

// Initialize database schema
db.exec(`
  CREATE TABLE IF NOT EXISTS fah_verifications (
    id TEXT PRIMARY KEY,
    wallet_address TEXT NOT NULL,
    fah_username TEXT NOT NULL,
    total_credits INTEGER NOT NULL,
    work_units INTEGER NOT NULL,
    last_claimed_credits INTEGER NOT NULL DEFAULT 0,
    reward_amount TEXT NOT NULL,
    verified INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(wallet_address, fah_username)
  );

  CREATE INDEX IF NOT EXISTS idx_wallet_address ON fah_verifications(wallet_address);
  CREATE INDEX IF NOT EXISTS idx_fah_username ON fah_verifications(fah_username);
`);

export class FAHVerificationDatabase {
  /**
   * Save or update a verification
   */
  save(verification: FAHVerification): FAHVerification {
    const stmt = db.prepare(`
      INSERT INTO fah_verifications (
        id, wallet_address, fah_username, total_credits, work_units,
        last_claimed_credits, reward_amount, verified, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(wallet_address, fah_username) DO UPDATE SET
        total_credits = excluded.total_credits,
        work_units = excluded.work_units,
        reward_amount = excluded.reward_amount,
        updated_at = excluded.updated_at
    `);

    stmt.run(
      verification.id,
      verification.walletAddress,
      verification.fahUsername,
      verification.totalCredits,
      verification.workUnits,
      verification.lastClaimedCredits,
      verification.rewardAmount,
      verification.verified ? 1 : 0,
      verification.createdAt.getTime(),
      verification.updatedAt.getTime()
    );

    return verification;
  }

  /**
   * Get verification by wallet address and FAH username
   */
  findByWalletAndUsername(
    walletAddress: string,
    fahUsername: string
  ): FAHVerification | undefined {
    const stmt = db.prepare(`
      SELECT * FROM fah_verifications
      WHERE LOWER(wallet_address) = LOWER(?) AND LOWER(fah_username) = LOWER(?)
    `);

    const row = stmt.get(walletAddress, fahUsername) as any;
    return row ? this.rowToVerification(row) : undefined;
  }

  /**
   * Get all verifications for a wallet
   */
  findByWallet(walletAddress: string): FAHVerification[] {
    const stmt = db.prepare(`
      SELECT * FROM fah_verifications
      WHERE LOWER(wallet_address) = LOWER(?)
      ORDER BY updated_at DESC
    `);

    const rows = stmt.all(walletAddress) as any[];
    return rows.map(row => this.rowToVerification(row));
  }

  /**
   * Get all pending claims (verified but not yet fully claimed)
   */
  getPendingClaims(walletAddress: string): FAHVerification[] {
    const stmt = db.prepare(`
      SELECT * FROM fah_verifications
      WHERE LOWER(wallet_address) = LOWER(?) AND verified = 1 AND total_credits > last_claimed_credits
      ORDER BY updated_at DESC
    `);

    const rows = stmt.all(walletAddress) as any[];
    return rows.map(row => this.rowToVerification(row));
  }

  /**
   * Mark credits as claimed
   */
  markClaimed(walletAddress: string, fahUsername: string, creditsClaimed: number): void {
    const stmt = db.prepare(`
      UPDATE fah_verifications
      SET last_claimed_credits = last_claimed_credits + ?,
          updated_at = ?
      WHERE LOWER(wallet_address) = LOWER(?) AND LOWER(fah_username) = LOWER(?)
    `);

    stmt.run(creditsClaimed, Date.now(), walletAddress, fahUsername);
  }

  /**
   * Get all verifications (for Merkle tree generation)
   */
  getAll(): FAHVerification[] {
    const stmt = db.prepare('SELECT * FROM fah_verifications ORDER BY created_at DESC');
    const rows = stmt.all() as any[];
    return rows.map(row => this.rowToVerification(row));
  }

  /**
   * Get all pending claims across all wallets (for Merkle tree)
   */
  getAllPendingClaims(): FAHVerification[] {
    const stmt = db.prepare(`
      SELECT * FROM fah_verifications
      WHERE verified = 1 AND total_credits > last_claimed_credits
      ORDER BY updated_at DESC
    `);

    const rows = stmt.all() as any[];
    return rows.map(row => this.rowToVerification(row));
  }

  /**
   * Convert database row to FAHVerification object
   */
  private rowToVerification(row: any): FAHVerification {
    return {
      id: row.id,
      walletAddress: row.wallet_address,
      fahUsername: row.fah_username,
      totalCredits: row.total_credits,
      workUnits: row.work_units,
      lastClaimedCredits: row.last_claimed_credits,
      rewardAmount: row.reward_amount,
      verified: row.verified === 1,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at)
    };
  }

  count(): number {
    const row = db.prepare(`SELECT COUNT(*) as count FROM fah_verifications`).get() as { count: number };
    return row.count;
  }

  /** Test helper. Production code does not call this. */
  clearAll(): void {
    db.exec(`DELETE FROM fah_verifications`);
  }

  /**
   * Close database connection
   */
  close(): void {
    db.close();
  }
}

// Singleton instance
export const fahVerificationDb = new FAHVerificationDatabase();
