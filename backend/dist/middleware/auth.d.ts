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
import { Request, Response, NextFunction } from 'express';
export declare function logAuthStartupWarnings(): void;
/**
 * Middleware: require a valid ADMIN_API_KEY.
 * Used for task creation, result listing, and reward admin endpoints.
 */
export declare function requireAdminKey(req: Request, res: Response, next: NextFunction): Response<any, Record<string, any>> | undefined;
/**
 * Middleware: require a valid WORKER_API_KEY.
 * Used for task fetch and result submission endpoints.
 */
export declare function requireWorkerKey(req: Request, res: Response, next: NextFunction): Response<any, Record<string, any>> | undefined;
//# sourceMappingURL=auth.d.ts.map