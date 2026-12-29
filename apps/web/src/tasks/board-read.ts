export const OLD_AFTER_MS = 30_000;

export type ReadState = 'none' | 'fresh' | 'old';

export interface Read {
  readonly readAt: number;
  readonly failed: boolean;
  readonly shownAt: number;
  readonly now: number;
}

export function readState({ readAt, failed, shownAt, now }: Read): ReadState {
  if (readAt === 0) return 'none';
  if (failed || now - Math.max(readAt, shownAt) > OLD_AFTER_MS) return 'old';
  return 'fresh';
}
