/** Integer FLKC math. 1 FLKC = 10^18 wei. Accuracy is parts per million (1e6 = 100%). */

export const WEI_PER_FLKC = 10n ** 18n;
export const ACCURACY_PPM_SCALE = 1_000_000n;

const warnedRates = new Set<string>();

/** Parse a non-negative decimal token amount into wei. Rejects exponents and >18 fractional digits. */
export function parseFlkcToWei(value: string): bigint | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,18})?$/.test(trimmed)) return null;
  const [whole, frac = ''] = trimmed.split('.');
  const fracPadded = frac.padEnd(18, '0');
  return BigInt(whole) * WEI_PER_FLKC + BigInt(fracPadded);
}

export function flkcRateWei(name: string, fallback: string): bigint {
  const fallbackWei = parseFlkcToWei(fallback);
  if (fallbackWei === null) {
    throw new Error(`Invalid fallback FLKC amount for ${name}`);
  }
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallbackWei;
  const parsed = parseFlkcToWei(raw);
  if (parsed === null) {
    if (!warnedRates.has(name)) {
      console.warn(`[REWARD] ${name} must be a non-negative decimal with at most 18 places; using ${fallback}`);
      warnedRates.add(name);
    }
    return fallbackWei;
  }
  return parsed;
}

/** Clamp a reported accuracy into 0..1_000_000 ppm. Out-of-range and non-numeric values cannot inflate payouts. */
export function accuracyToPpm(value: unknown): bigint {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return 0n;
    if (value >= 1) return ACCURACY_PPM_SCALE;
    return BigInt(Math.round(value * 1_000_000));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+(\.\d+)?$/.test(trimmed)) return 0n;
    const [whole, frac = ''] = trimmed.split('.');
    if (BigInt(whole) >= 1n) return ACCURACY_PPM_SCALE;
    const ppm = BigInt((frac + '000000').slice(0, 6));
    return ppm > ACCURACY_PPM_SCALE ? ACCURACY_PPM_SCALE : ppm;
  }
  return 0n;
}

export function accuracyPpmFromMetricsJson(raw: unknown): bigint {
  if (typeof raw !== 'string' || raw.length === 0) return 0n;
  try {
    const metrics = JSON.parse(raw) as { accuracy?: unknown };
    return accuracyToPpm(metrics?.accuracy);
  } catch {
    return 0n;
  }
}

/** Display string with `fractionDigits` decimal places. Truncates toward zero; does not round in float. */
export function formatWei(wei: bigint, fractionDigits = 6): string {
  const negative = wei < 0n;
  const abs = negative ? -wei : wei;
  const whole = abs / WEI_PER_FLKC;
  const fracFull = (abs % WEI_PER_FLKC).toString().padStart(18, '0');
  const frac = fracFull.slice(0, fractionDigits).padEnd(fractionDigits, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${frac}`;
}

export function taskRewardWei(tasks: number, totalAccuracyPpm: bigint): bigint {
  if (tasks <= 0) return 0n;
  const base = flkcRateWei('FLKC_PER_TASK', '1');
  const bonus = flkcRateWei('FLKC_ACCURACY_MULTIPLIER', '0.5');
  const ppm = totalAccuracyPpm < 0n ? 0n : totalAccuracyPpm;
  return base * BigInt(tasks) + (bonus * ppm) / ACCURACY_PPM_SCALE;
}
