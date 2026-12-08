/**
 * FolkCompute — API Key Authentication Middleware
 * ===================================================
 * Protects admin and worker endpoints with shared API keys.
 *
 * Fail closed: if ADMIN_API_KEY or WORKER_API_KEY is unset or blank,
 * the routes that require that key reject every request.
 *
 * Clients pass the key in either header:
 *   Authorization: Bearer <key>
 *   X-API-Key: <key>
 */

import { createHash, timingSafeEqual } from 'crypto';
import { Request, Response, NextFunction } from 'express';

/**
 * Compare two secrets without short-circuiting on the first differing byte.
 * Both sides are hashed to a fixed 32-byte digest first so a length mismatch
 * cannot skip the comparison or leak the expected length through timingSafeEqual.
 */
export function secretsMatch(provided: string, expected: string): boolean {
  const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

function configuredKey(name: 'ADMIN_API_KEY' | 'WORKER_API_KEY'): string | null {
  const value = process.env[name];
  if (!value || !value.trim()) {
    return null;
  }
  return value.trim();
}

export function logAuthStartupWarnings(): void {
  if (!configuredKey('ADMIN_API_KEY')) {
    console.warn('[AUTH] ADMIN_API_KEY is unset — admin endpoints will reject every request');
  }
  if (!configuredKey('WORKER_API_KEY')) {
    console.warn('[AUTH] WORKER_API_KEY is unset — worker endpoints will reject every request');
  }
}

function extractBearer(req: Request): string | null {
  const xApiKey = req.headers['x-api-key'];
  if (typeof xApiKey === 'string' && xApiKey.trim()) {
    return xApiKey.trim();
  }
  if (Array.isArray(xApiKey) && xApiKey[0]?.trim()) {
    return xApiKey[0].trim();
  }
  const header = req.headers['authorization'] || '';
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    return token || null;
  }
  return null;
}

function reject(res: Response, message: string) {
  return res.status(401).json({ error: message });
}

/**
 * Middleware: require a valid ADMIN_API_KEY.
 * Used for task creation, result listing, and reward admin endpoints.
 */
export function requireAdminKey(req: Request, res: Response, next: NextFunction) {
  const adminKey = configuredKey('ADMIN_API_KEY');
  if (!adminKey) {
    return reject(res, 'Unauthorized: ADMIN_API_KEY is not configured');
  }
  const provided = extractBearer(req);
  if (!provided || !secretsMatch(provided, adminKey)) {
    return reject(res, 'Unauthorized: invalid or missing API key');
  }
  next();
}

/**
 * Middleware: require a valid WORKER_API_KEY.
 * Used for task fetch and result submission endpoints.
 */
export function requireWorkerKey(req: Request, res: Response, next: NextFunction) {
  const workerKey = configuredKey('WORKER_API_KEY');
  if (!workerKey) {
    return reject(res, 'Unauthorized: WORKER_API_KEY is not configured');
  }
  const provided = extractBearer(req);
  if (!provided || !secretsMatch(provided, workerKey)) {
    return reject(res, 'Unauthorized: invalid or missing worker API key');
  }
  next();
}
