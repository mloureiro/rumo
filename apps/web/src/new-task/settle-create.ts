import type { UiTask } from '@rumo/contract';

import type { CreateAttempt } from '../drafts/index.js';

export type CreateOutcome = 'created' | 'existing' | 'outdated';

// Sealing draws a fresh nonce, so the stored title equals the sent one only when this request made the task.
export function settleCreate(
  sent: { readonly title: string },
  answer: Pick<UiTask, 'title'> | null,
  attempt: CreateAttempt,
): CreateOutcome {
  if (answer === null || answer.title === sent.title) return 'created';
  if (attempt.edited) return 'outdated';
  return 'existing';
}
