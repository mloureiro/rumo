import { UnreadableAnswerError } from '../auth/api.js';
import { ApiError } from '../session/index.js';

export function failureText(cause: unknown, action: string, afterUnreadable: string): string {
  if (cause instanceof ApiError) return cause.message;

  if (cause instanceof UnreadableAnswerError) return `${cause.message} ${afterUnreadable}`;

  if (cause instanceof TypeError) return `${action} did not reach the server. Try again.`;

  if (cause instanceof Error && cause.message !== '') return cause.message;

  return `${action} failed.`;
}
