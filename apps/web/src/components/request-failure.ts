import { UnreadableAnswerError } from '../auth/api.js';
import { ApiError } from '../session/index.js';
import { MissingFeatureError, ServerUnavailable } from '../transport/client.js';
import { NoAnswerError } from '../transport/deadline.js';

export type FailureKind =
  | 'connection'
  | 'unreadable'
  | 'unavailable'
  | 'not-offered'
  | 'signed-out'
  | 'origin'
  | 'forbidden'
  | 'missing'
  | 'slow'
  | 'conflict'
  | 'outdated'
  | 'busy'
  | 'server'
  | 'refused'
  | 'unexpected';

export type OwnReasons = Readonly<Partial<Record<FailureKind, string>>>;

export const WHEN_RUNNING: OwnReasons = {
  conflict: 'It is running: wait until it reports back.',
};

export const REASONS: Readonly<Record<Exclude<FailureKind, 'unreadable'>, string>> = {
  connection: 'The connection to the server was lost.',
  unavailable: 'The server is not available.',
  'not-offered': 'This server does not offer it.',
  'signed-out': 'Your sign-in on this server has ended.',
  origin: 'This server does not accept requests from this address.',
  forbidden: 'The server does not allow it.',
  missing: 'It no longer exists on this server.',
  slow: 'The server took too long to answer.',
  conflict: 'The server refused it in its current state.',
  outdated: 'This server needs a newer version of this app.',
  busy: 'The server is handling too many requests.',
  server: 'The server could not finish the request.',
  refused: 'The server refused the request.',
  unexpected: 'An unexpected error stopped it.',
};

export const UNREADABLE = "The server's answer could not be read.";
const UNREADABLE_NEXT = 'It may have worked: reload the page to check.';

const apiKindOf = ({ status, code }: ApiError): FailureKind => {
  if (code === 'not-enabled') return 'not-offered';
  if (status === 401) return 'signed-out';
  if (code === 'origin-refused') return 'origin';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'missing';
  if (status === 408 || status === 504) return 'slow';
  if (status === 409) return 'conflict';
  if (status === 412 || status === 422) return 'outdated';
  if (status === 429) return 'busy';
  if (status >= 500) return 'server';
  return 'refused';
};

export const failureKindOf = (cause: unknown): FailureKind => {
  if (cause instanceof TypeError) return 'connection';
  if (cause instanceof NoAnswerError) return 'slow';
  if (cause instanceof UnreadableAnswerError) return 'unreadable';
  if (cause instanceof ServerUnavailable) return 'unavailable';
  if (cause instanceof MissingFeatureError) return 'not-offered';
  if (cause instanceof ApiError) return apiKindOf(cause);
  return 'unexpected';
};

export const failureSentence = (lead: string, cause: unknown, own: OwnReasons = {}): string => {
  const kind = failureKindOf(cause);
  if (kind === 'unreadable') return `${UNREADABLE} ${own.unreadable ?? UNREADABLE_NEXT}`;
  return `${lead} ${own[kind] ?? REASONS[kind]}`;
};

export const OUTCOME_UNKNOWN: readonly FailureKind[] = [
  'connection',
  'unreadable',
  'slow',
  'server',
];

const unknownReason = (kind: FailureKind): string =>
  kind === 'unreadable' ? UNREADABLE : REASONS[kind];

export const NOTHING_CHANGED = 'Nothing was changed.';

export const messageFailureSentence = (cause: unknown, repeatable: boolean): string => {
  const kind = failureKindOf(cause);
  if (!OUTCOME_UNKNOWN.includes(kind)) return failureSentence(NOTHING_CHANGED, cause);
  const next = repeatable
    ? 'Sending it again will not repeat it.'
    : 'Check the conversation before sending it again.';
  return `${unknownReason(kind)} The message may have been sent. ${next}`;
};

export type CreatedNoun = 'task' | 'epic' | 'project' | 'fork';

export const createFailureSentence = (
  noun: CreatedNoun,
  lead: string,
  cause: unknown,
  retried: boolean,
): string => {
  const kind = failureKindOf(cause);
  if (OUTCOME_UNKNOWN.includes(kind)) {
    return `${unknownReason(kind)} The ${noun} may have been created. Trying again will not make a second one.`;
  }
  if (kind === 'conflict' && retried) {
    return `${lead} ${REASONS.conflict} An earlier try may have created it: check the board.`;
  }
  return failureSentence(lead, cause);
};
