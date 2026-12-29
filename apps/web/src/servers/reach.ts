import type { Silence } from './connection.js';

export const SILENT_AFTER_FAILURES = 2;
export const SILENT_AFTER_MS = 7_500;
export const SLOW_SILENT_AFTER_MS = 30_000;

export interface Reach {
  readonly answeredAt: number | null;
  readonly failures: number;
  readonly firstFailureAt: number | null;
  readonly silence: Silence | null;
}

export const NO_REACH: Reach = {
  answeredAt: null,
  failures: 0,
  firstFailureAt: null,
  silence: null,
};

export const heard = (reach: Reach, now: number): Reach => ({
  ...reach,
  ...NO_REACH,
  answeredAt: now,
});

const sameSilence = (held: Silence, next: Silence): boolean =>
  held.state === 'server-error' && next.state === 'server-error'
    ? held.status === next.status
    : held.state === next.state;

export function missed(reach: Reach, failure: Silence, startedAt: number, now: number): Reach {
  if (reach.answeredAt !== null && reach.answeredAt > startedAt) return reach;
  const failures = reach.failures + 1;
  // Counted from when the failure arrived: a machine that slept during a probe would otherwise count the sleep.
  const firstFailureAt = reach.firstFailureAt ?? now;
  const lasted = failures >= SILENT_AFTER_FAILURES && now - firstFailureAt >= SILENT_AFTER_MS;
  // A probe can time out in the browser's own connection queue while the server answers everything else.
  const onlySlow =
    failure.state === 'timeout' &&
    reach.answeredAt !== null &&
    now - reach.answeredAt < SLOW_SILENT_AFTER_MS;
  const declared = lasted && !onlySlow ? failure : reach.silence;
  const silence =
    reach.silence !== null && sameSilence(reach.silence, failure) ? reach.silence : declared;
  return { answeredAt: reach.answeredAt, failures, firstFailureAt, silence };
}
