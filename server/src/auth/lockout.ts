// Account lockout after repeated failed logins (CONCEPT 4.6):
// after 5 failures the account is locked for 1, 2, 4, ... up to 30 minutes.

export const FREE_ATTEMPTS = 5;
export const MAX_LOCK_MINUTES = 30;

/** Lock duration in ms after the given total number of consecutive failures (0 = no lock). */
export function lockDurationMs(failures: number): number {
  if (failures < FREE_ATTEMPTS) return 0;
  const minutes = Math.min(MAX_LOCK_MINUTES, 2 ** (failures - FREE_ATTEMPTS));
  return minutes * 60_000;
}
