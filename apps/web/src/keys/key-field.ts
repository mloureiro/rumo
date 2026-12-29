import { passphraseProblem } from '@rumo/sealing';

import { PASSPHRASES_DIFFER, WRONG_PASSPHRASE, WRONG_RECOVERY_KEY } from './actions.js';

export type KeyField = 'passphrase' | 'confirmation' | 'recovery-key';

const FIELD_OF: ReadonlyMap<string | null, KeyField> = new Map([
  [WRONG_PASSPHRASE, 'passphrase'],
  [passphraseProblem(''), 'passphrase'],
  [PASSPHRASES_DIFFER, 'confirmation'],
  [WRONG_RECOVERY_KEY, 'recovery-key'],
]);

export function placedError(error: string | null): {
  readonly at: (field: KeyField) => string | null;
  readonly elsewhere: string | null;
} {
  const field = error === null ? undefined : FIELD_OF.get(error);
  return {
    at: (candidate) => (candidate === field ? error : null),
    elsewhere: field === undefined ? error : null,
  };
}
