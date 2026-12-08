/**
 * Reward-path feature flags.
 *
 * Both default OFF. Turning one on accepts worker-supplied or username-supplied
 * credit that this coordinator cannot prove. The planned replacement is
 * BOINC credit verified out of band, which is not implemented here.
 */

function envEnabled(name: string): boolean {
  const raw = (process.env[name] ?? '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

/** Pay epoch rewards for hash/signature results the worker reports itself. */
export function selfReportedRewardsEnabled(): boolean {
  return envEnabled('ENABLE_SELF_REPORTED_REWARDS');
}

/** Credit Folding@home usernames to wallets and build F@H Merkle rewards. */
export function fahRewardsEnabled(): boolean {
  return envEnabled('ENABLE_FAH_REWARDS');
}

export const SELF_REPORTED_REWARDS_DISABLED_NOTE =
  'Self-reported results are stored but not paid. ENABLE_SELF_REPORTED_REWARDS is off. ' +
  'A hash over worker-supplied values is not proof of work. ' +
  'BOINC credit verification is the planned replacement.';

export const FAH_REWARDS_DISABLED_ERROR =
  'Folding@home reward crediting is disabled. A public username is not proof the wallet owner did the work. ' +
  'BOINC credit verification is the planned replacement. ' +
  'Set ENABLE_FAH_REWARDS=true only if you explicitly accept that risk.';
