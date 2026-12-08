import { Router } from 'express';
import { getBytes, verifyMessage } from 'ethers';
import { taskService, AIMetrics } from '../services/task.service';
import { requireAdminKey, requireWorkerKey } from '../middleware/auth';
import { validateSubmitResult } from '../middleware/validate';
import { selfReportedRewardsEnabled, SELF_REPORTED_REWARDS_DISABLED_NOTE } from '../utils/flags';
import { canonicalResultHash, taskConfigMatches } from '../utils/result-hash';

export const resultsRouter = Router();

/**
 * The hash covers worker-supplied metrics. It is accepted as a fingerprint only
 * when the submitted config is the task payload. It is not proof the work ran.
 * Epoch pay is a separate rewardEligible bit, default off.
 */
function verifyAIHash(
  taskId: string,
  taskPayload: string,
  config: Record<string, unknown>,
  metrics: AIMetrics,
  submittedHash: string
): boolean {
  try {
    if (!taskConfigMatches(taskPayload, config)) return false;
    const expected = canonicalResultHash(taskId, config, metrics);
    return expected.toLowerCase() === submittedHash.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * POST /api/results
 * Worker: submit a completed task result.
 *
 * Body (AI worker):   { id, worker, hash, signature, metrics, config }
 * Body (legacy Rust): { id, worker, hash, signature }
 */
resultsRouter.post('/', requireWorkerKey, validateSubmitResult, (req, res) => {
  const { id, worker, hash, signature, metrics, config } = req.body;

  const task = taskService.getTask(id);
  if (!task) return res.status(404).json({ error: 'task not found' });

  let validSignature = false;

  if (metrics && config) {
    validSignature = verifyAIHash(id, task.payload, config, metrics as AIMetrics, hash);
  } else {
    // Legacy path: the wallet signed the hash. The hash is still not tied to
    // a measured BOINC result, so reward eligibility stays behind the flag.
    try {
      const recovered = verifyMessage(getBytes(hash), signature);
      validSignature = recovered.toLowerCase() === String(worker).toLowerCase();
    } catch (_e) {
      validSignature = false;
    }
  }

  const rewardEligible = validSignature && selfReportedRewardsEnabled();
  const stored = taskService.addResult({
    id,
    worker,
    hash,
    signature,
    receivedAt: Date.now(),
    validSignature,
    rewardEligible,
    metrics: metrics as AIMetrics | undefined,
    config: config as Record<string, unknown> | undefined,
  });

  let rewardNote: string | undefined;
  if (!stored.rewardEligible) {
    if (!stored.validSignature) {
      rewardNote = 'Result was stored but did not pass verification, so it will not be paid.';
    } else if (!selfReportedRewardsEnabled()) {
      rewardNote = SELF_REPORTED_REWARDS_DISABLED_NOTE;
    } else {
      rewardNote = 'This task and wallet were already stored and are not reward-eligible.';
    }
  }

  res.json({
    accepted: true,
    duplicate: stored.duplicate,
    validSignature: stored.validSignature,
    rewardEligible: stored.rewardEligible,
    ...(rewardNote ? { rewardNote } : {}),
  });
});

/**
 * GET /api/results
 * Admin-only: list all submitted results.
 */
resultsRouter.get('/', requireAdminKey, (_req, res) => {
  res.json({ results: taskService.getResults() });
});
