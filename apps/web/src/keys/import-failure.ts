import { UnreadableAnswerError } from '../auth/api.js';
import { REASONS, UNREADABLE } from '../components/request-failure.js';
import { ApiError } from '../session/index.js';
import { MissingFeatureError } from '../transport/client.js';

export type FailureKind =
  | 'connection'
  | 'server'
  | 'slow'
  | 'busy'
  | 'unreadable'
  | 'signed-out'
  | 'other-key'
  | 'origin'
  | 'too-large'
  | 'malformed'
  | 'outdated'
  | 'not-offered'
  | 'refused'
  | 'unexpected';

export type FailureNext = 'again' | 'sign-in' | 'update' | 'none';

export interface ImportFailure {
  readonly kind: FailureKind;
  readonly reason: string;
  readonly next: FailureNext;
}

const KINDS: Readonly<Record<FailureKind, { reason: string; next: FailureNext }>> = {
  connection: { reason: REASONS.connection, next: 'again' },
  server: { reason: REASONS.server, next: 'again' },
  slow: { reason: REASONS.slow, next: 'again' },
  busy: { reason: REASONS.busy, next: 'again' },
  unreadable: { reason: UNREADABLE, next: 'again' },
  'signed-out': { reason: REASONS['signed-out'], next: 'sign-in' },
  'other-key': {
    reason: 'This server holds another encryption key for your account.',
    next: 'none',
  },
  origin: { reason: REASONS.origin, next: 'none' },
  'too-large': {
    reason: 'Part of this file is larger than this server accepts.',
    next: 'none',
  },
  malformed: { reason: 'The server refused part of this file as malformed.', next: 'none' },
  outdated: { reason: REASONS.outdated, next: 'update' },
  'not-offered': { reason: 'This server does not offer account import.', next: 'none' },
  refused: { reason: 'The server refused part of this file.', next: 'none' },
  unexpected: { reason: REASONS.unexpected, next: 'again' },
};

const apiKindOf = ({ status, code }: ApiError): FailureKind => {
  if (status === 408 || status === 504) return 'slow';
  if (status >= 500) return 'server';
  if (status === 429) return 'busy';
  if (status === 401) return 'signed-out';
  if (status === 403 && code === 'forbidden') return 'other-key';
  if (status === 403 && code === 'origin-refused') return 'origin';
  if (status === 413) return 'too-large';
  if (status === 400 || status === 422) return 'malformed';
  if (status === 412) return 'outdated';
  if (status === 404) return 'not-offered';
  return 'refused';
};

const kindOf = (cause: unknown): FailureKind => {
  if (cause instanceof TypeError) return 'connection';
  if (cause instanceof UnreadableAnswerError) return 'unreadable';
  if (cause instanceof MissingFeatureError) return 'not-offered';
  if (cause instanceof ApiError) return apiKindOf(cause);
  return 'unexpected';
};

export const failureOf = (cause: unknown): ImportFailure => {
  const kind = kindOf(cause);
  return { kind, ...KINDS[kind] };
};

const STOPPED_ENDING: Readonly<Record<FailureNext, string>> = {
  again: 'Import the same file again to add the rest.',
  'sign-in': 'Sign in again, then import the same file to add the rest.',
  update: 'Update this app, then import the same file to add the rest.',
  none: 'Importing the same file again stops at the same place.',
};

const NOT_STARTED_ENDING: Readonly<Record<FailureNext, string>> = {
  again: 'Import the file again.',
  'sign-in': 'Sign in again, then import the file.',
  update: 'Update this app, then import the file.',
  none: 'Importing the file again stops at the same place.',
};

export const stoppedSentence = (failure: ImportFailure): string =>
  `The import stopped before it finished. ${failure.reason} The rows already imported are kept. ${STOPPED_ENDING[failure.next]}`;

export const notStartedSentence = (failure: ImportFailure): string =>
  `The import could not start. ${failure.reason} Nothing was imported. ${NOT_STARTED_ENDING[failure.next]}`;
