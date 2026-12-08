import { createHash } from 'crypto';

/**
 * Deep-sort replacer for JSON.stringify. Matches Python json.dumps(sort_keys=True,
 * separators=(',', ':')) for plain JSON values the worker submits.
 */
function deepSortReplacer(_key: string, value: unknown): unknown {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce((sorted: Record<string, unknown>, k) => {
        sorted[k] = (value as Record<string, unknown>)[k];
        return sorted;
      }, {});
  }
  return value;
}

export function canonicalResultHash(
  taskId: string,
  config: Record<string, unknown>,
  metrics: { accuracy?: unknown; final_loss?: unknown; param_count?: unknown }
): string {
  const obj = {
    task_id: taskId,
    config,
    accuracy: metrics.accuracy,
    final_loss: metrics.final_loss,
    param_count: metrics.param_count,
  };
  const canonical = JSON.stringify(obj, deepSortReplacer);
  return '0x' + createHash('sha256').update(canonical).digest('hex');
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value !== null && typeof value === 'object') {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(src).sort()) {
      out[key] = sortValue(src[key]);
    }
    return out;
  }
  return value;
}

/** True when the submitted config is the task payload the coordinator stored. */
export function taskConfigMatches(taskPayload: string, submitted: unknown): boolean {
  try {
    const expected = JSON.parse(taskPayload) as unknown;
    return JSON.stringify(sortValue(expected)) === JSON.stringify(sortValue(submitted));
  } catch {
    return false;
  }
}
