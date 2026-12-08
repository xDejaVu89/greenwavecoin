/**
 * FolkCompute — Input Validation Middleware
 * =============================================
 * Validates and sanitizes incoming request bodies to prevent
 * malformed data from reaching the database or business logic.
 */

import { Request, Response, NextFunction } from 'express';
import { normalizeWallet } from '../utils/wallet';

/** 0x-prefixed hex hash (sha256 = 64 hex chars, blake3 = 64 hex chars) */
const HEX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
/** Ethereum signature (65 bytes = 130 hex chars) */
const ETH_SIG_RE = /^0x[0-9a-fA-F]{130}$/;

function isString(v: unknown): v is string {
  return typeof v === 'string';
}

function isNumber(v: unknown): v is number {
  return typeof v === 'number' && isFinite(v);
}

/** Bounds used by result submission. Accuracy above 1 must not be storable. */
export function aiMetricsError(metrics: unknown): string | null {
  if (typeof metrics !== 'object' || metrics === null || Array.isArray(metrics)) {
    return 'metrics must be an object';
  }
  const m = metrics as Record<string, unknown>;
  if (!isNumber(m.accuracy) || m.accuracy < 0 || m.accuracy > 1) {
    return 'metrics.accuracy must be a finite number between 0 and 1';
  }
  if (!isNumber(m.final_loss) || m.final_loss < 0) {
    return 'metrics.final_loss must be a non-negative finite number';
  }
  if (!isNumber(m.training_time_seconds) || m.training_time_seconds < 0 || m.training_time_seconds > 7 * 24 * 3600) {
    return 'metrics.training_time_seconds must be a finite number between 0 and 604800';
  }
  if (!isNumber(m.param_count) || m.param_count < 0 || m.param_count > 1_000_000_000) {
    return 'metrics.param_count must be a finite number between 0 and 1000000000';
  }
  return null;
}

/**
 * Validate POST /api/tasks/create
 */
export function validateCreateTask(req: Request, res: Response, next: NextFunction) {
  const { payload } = req.body || {};
  if (!isString(payload) || payload.length === 0) {
    return res.status(400).json({ error: 'payload must be a non-empty string' });
  }
  if (payload.length > 8192) {
    return res.status(400).json({ error: 'payload too large (max 8192 bytes)' });
  }
  // Validate that payload is valid JSON
  try {
    JSON.parse(payload);
  } catch {
    return res.status(400).json({ error: 'payload must be valid JSON' });
  }
  next();
}

/**
 * Validate POST /api/results
 */
export function validateSubmitResult(req: Request, res: Response, next: NextFunction) {
  const { id, worker, hash, signature, metrics, config } = req.body || {};

  if (!isString(id) || id.length === 0) {
    return res.status(400).json({ error: 'id must be a non-empty string' });
  }
  const normalizedWorker = normalizeWallet(worker);
  if (!normalizedWorker) {
    return res.status(400).json({ error: 'worker must be a valid Ethereum address (0x + 40 hex, EIP-55 if mixed case)' });
  }
  req.body.worker = normalizedWorker;
  if (!isString(hash) || !HEX_HASH_RE.test(hash)) {
    return res.status(400).json({ error: 'hash must be a 0x-prefixed 32-byte hex string' });
  }
  // 65-byte hex signature. The AI worker sends a zero placeholder of this length.
  if (!isString(signature) || !ETH_SIG_RE.test(signature)) {
    return res.status(400).json({ error: 'signature must be a 0x-prefixed 65-byte hex string' });
  }

  if (metrics !== undefined) {
    const metricsError = aiMetricsError(metrics);
    if (metricsError) {
      return res.status(400).json({ error: metricsError });
    }
  }

  if (config !== undefined && (typeof config !== 'object' || config === null)) {
    return res.status(400).json({ error: 'config must be an object' });
  }

  next();
}

/**
 * Validate GET /api/ai/leaderboard and similar wallet-param routes
 */
export function validateWalletParam(req: Request, res: Response, next: NextFunction) {
  const { wallet } = req.params;
  if (wallet && !normalizeWallet(wallet)) {
    return res.status(400).json({ error: 'wallet must be a valid Ethereum address' });
  }
  next();
}
