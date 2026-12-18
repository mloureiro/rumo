export const CHANGE_FAILED = 'The change failed.';

export const failureReason = (error: unknown, fallback: string = CHANGE_FAILED): string =>
  error instanceof Error && error.message !== '' ? error.message : fallback;
