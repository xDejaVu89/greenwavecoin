import { Router, Request, Response } from 'express';
import { createHash } from 'crypto';
import { requireWorkerKey } from '../middleware/auth';
import { aiMetricsError } from '../middleware/validate';
import { taskService, AIMetrics } from '../services/task.service';
import { selfReportedRewardsEnabled, SELF_REPORTED_REWARDS_DISABLED_NOTE } from '../utils/flags';
import { normalizeWallet } from '../utils/wallet';
import { accuracyToPpm, formatWei, taskRewardWei } from '../utils/reward-math';

const router = Router();

/**
 * GET /api/ai/leaderboard
 * Returns the top workers ranked by number of valid tasks completed and
 * average accuracy. Used by the Electron dashboard and public explorer.
 */
router.get('/leaderboard', (_req: Request, res: Response) => {
  const results = taskService.getResults();

  // Aggregate per-worker stats
  const workerStats: Record<string, {
    wallet: string;
    tasksCompleted: number;
    totalAccuracy: number;
    totalTrainingTime: number;
    invalidSubmissions: number;
    rewardTasks: number;
    rewardPpm: bigint;
  }> = {};

  for (const r of results) {
    const wallet = normalizeWallet(r.worker) ?? (r.worker || '').toLowerCase();
    if (!wallet) continue;

    if (!workerStats[wallet]) {
      workerStats[wallet] = {
        wallet,
        tasksCompleted: 0,
        totalAccuracy: 0,
        totalTrainingTime: 0,
        invalidSubmissions: 0,
        rewardTasks: 0,
        rewardPpm: 0n,
      };
    }

    const metrics = (r as any).metrics || {};
    const accuracy = typeof metrics.accuracy === 'number' && Number.isFinite(metrics.accuracy)
      ? Math.min(1, Math.max(0, metrics.accuracy))
      : 0;
    const trainingTime = typeof metrics.training_time_seconds === 'number' && Number.isFinite(metrics.training_time_seconds)
      ? metrics.training_time_seconds : 0;

    if (r.validSignature !== false) {
      workerStats[wallet].tasksCompleted += 1;
      workerStats[wallet].totalAccuracy += accuracy;
      workerStats[wallet].totalTrainingTime += trainingTime;
      if (r.rewardEligible) {
        workerStats[wallet].rewardTasks += 1;
        workerStats[wallet].rewardPpm += accuracyToPpm(accuracy);
      }
    } else {
      workerStats[wallet].invalidSubmissions += 1;
    }
  }

  // Build leaderboard array
  const leaderboard = Object.values(workerStats)
    .map(w => {
      const avgAccuracy = w.tasksCompleted > 0
        ? Math.round((w.totalAccuracy / w.tasksCompleted) * 10000) / 10000
        : 0;
      return {
        wallet: w.wallet,
        // Frontend-compatible field names
        tasks: w.tasksCompleted,
        avgAccuracy,
        // Extended fields
        tasksCompleted: w.tasksCompleted,
        averageAccuracy: avgAccuracy,
        totalTrainingTimeSeconds: Math.round(w.totalTrainingTime),
        invalidSubmissions: w.invalidSubmissions,
        // Only reward-eligible rows. Self-reported submissions are not payable by default.
        estimatedFlkcReward: Number(formatWei(taskRewardWei(w.rewardTasks, w.rewardPpm))),
      };
    })
    .sort((a, b) => b.tasks - a.tasks);

  res.json({ leaderboard, totalResults: results.length });
});


/**
 * GET /api/ai/best-configs
 * Returns the top-performing neural network configurations discovered so far.
 * Used by the evolution engine and public research dashboard.
 */
router.get('/best-configs', (_req: Request, res: Response) => {
  const results = taskService.getResults();

  const scored: Array<{ accuracy: number; config: any; taskId: string; worker: string }> = [];

  for (const r of results) {
    if (r.validSignature === false) continue;
    const metrics = (r as any).metrics || {};
    const config = (r as any).config || {};
    const accuracy = typeof metrics.accuracy === 'number' ? metrics.accuracy : 0;
    if (accuracy > 0 && Object.keys(config).length > 0) {
      scored.push({
        accuracy,
        config,
        taskId: r.id,
        worker: r.worker,
      });
    }
  }

  scored.sort((a, b) => b.accuracy - a.accuracy);
  const top = scored.slice(0, 20);

  res.json({
    bestConfigs: top,
    totalEvaluated: scored.length,
  });
});


/**
 * GET /api/ai/stats
 * Returns aggregate network statistics for the dashboard.
 */
router.get('/stats', (_req: Request, res: Response) => {
  const results = taskService.getResults();
  const validResults = results.filter(r => r.validSignature !== false);
  const invalidResults = results.filter(r => r.validSignature === false);

  const uniqueWorkers = new Set(results.map(r => r.worker?.toLowerCase()).filter(Boolean));

  let totalAccuracy = 0;
  let bestAccuracy = 0;
  let totalTrainingTime = 0;

  for (const r of validResults) {
    const metrics = (r as any).metrics || {};
    const accuracy = typeof metrics.accuracy === 'number' && Number.isFinite(metrics.accuracy)
      ? Math.min(1, Math.max(0, metrics.accuracy))
      : 0;
    const trainingTime = typeof metrics.training_time_seconds === 'number' && Number.isFinite(metrics.training_time_seconds)
      ? metrics.training_time_seconds : 0;
    totalAccuracy += accuracy;
    totalTrainingTime += trainingTime;
    if (accuracy > bestAccuracy) bestAccuracy = accuracy;
  }

  res.json({
    totalTasksCompleted: validResults.length,
    totalInvalidSubmissions: invalidResults.length,
    uniqueWorkers: uniqueWorkers.size,
    queueLength: taskService.getQueueLength(),
    averageAccuracy: validResults.length > 0
      ? Math.round((totalAccuracy / validResults.length) * 10000) / 10000
      : 0,
    bestAccuracy: Math.round(bestAccuracy * 10000) / 10000,
    bestAccuracyEver: Math.round(bestAccuracy * 10000) / 10000,
    totalComputeSeconds: Math.round(totalTrainingTime),
    networkStatus: 'active',
  });
});


/**
 * POST /api/ai/verify-result
 * Anti-cheat endpoint: re-computes the expected hash for a submitted result
 * and returns whether it matches. Used by the reward contract oracle.
 */
router.post('/verify-result', (req: Request, res: Response) => {
  const { taskId, config, metrics } = req.body || {};

  if (!taskId || !config || !metrics) {
    return res.status(400).json({ error: 'taskId, config, and metrics are required' });
  }

  const canonical = JSON.stringify(
    { task_id: taskId, config, accuracy: metrics.accuracy,
      final_loss: metrics.final_loss, param_count: metrics.param_count },
    Object.keys({ task_id: taskId, config, accuracy: metrics.accuracy,
      final_loss: metrics.final_loss, param_count: metrics.param_count }).sort()
  );
  const expectedHash = '0x' + createHash('sha256').update(canonical).digest('hex');

  const submittedHash = req.body.hash || '';
  const matches = submittedHash.toLowerCase() === expectedHash.toLowerCase();

  res.json({
    verified: matches,
    expectedHash,
    submittedHash,
  });
});

/**
 * POST /api/ai/tasks/fetch
 * Worker compatibility endpoint — maps to the internal task queue.
 * Body: { wallet: string }
 * Returns: { task } or 204 if queue is empty.
 */
router.post('/tasks/fetch', requireWorkerKey, (req: Request, res: Response) => {
  const task = taskService.getNextTask();
  if (!task) return res.status(204).send();
  res.json({ task });
});

/**
 * POST /api/ai/tasks/submit
 * Worker compatibility endpoint — maps to the results store.
 * Body: { taskId, wallet, metrics, resultHash }
 */
router.post('/tasks/submit', requireWorkerKey, (req: Request, res: Response) => {
  const { taskId, wallet, metrics, resultHash } = req.body || {};
  if (!taskId || !wallet || !metrics) {
    return res.status(400).json({ error: 'taskId, wallet, and metrics are required' });
  }
  const normalizedWallet = normalizeWallet(wallet);
  if (!normalizedWallet) {
    return res.status(400).json({ error: 'wallet must be a valid Ethereum address (0x + 40 hex, EIP-55 if mixed case)' });
  }
  const metricsError = aiMetricsError(metrics);
  if (metricsError) {
    return res.status(400).json({ error: metricsError });
  }
  const task = taskService.getTask(taskId);
  if (!task) return res.status(404).json({ error: 'task not found' });

  // Config comes from the stored task, not from the client. Accuracy is still
  // worker-supplied, so a matching hash is not proof of work.
  let config: Record<string, unknown> = {};
  try { config = JSON.parse(task.payload); } catch (_) { /* leave empty */ }

  const boundedHash = typeof resultHash === 'string' && resultHash.length <= 80 ? resultHash : '';
  let validSignature = false;
  try {
    const normalizedConfig = JSON.parse(JSON.stringify(config));
    const payloadStr = JSON.stringify(normalizedConfig, Object.keys(normalizedConfig).sort());
    const expected = createHash('sha256')
      .update(`${taskId}:${payloadStr}:${(metrics.accuracy as number).toFixed(4)}`)
      .digest('hex');
    validSignature = boundedHash.toLowerCase() === expected.toLowerCase();
  } catch (_) {
    validSignature = false;
  }

  const rewardEligible = validSignature && selfReportedRewardsEnabled();
  const stored = taskService.addResult({
    id: taskId,
    worker: normalizedWallet,
    hash: boundedHash,
    signature: '',
    receivedAt: Date.now(),
    validSignature,
    rewardEligible,
    metrics: metrics as AIMetrics,
    config,
  });

  let rewardNote: string | undefined;
  if (!stored.rewardEligible) {
    if (!selfReportedRewardsEnabled()) {
      rewardNote = SELF_REPORTED_REWARDS_DISABLED_NOTE;
    } else if (!stored.validSignature) {
      rewardNote = 'Result was stored but did not pass verification, so it will not be paid.';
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

export default router;
