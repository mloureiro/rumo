import { Button } from '@mantine/core';
import { useState, type FormEvent, type ReactNode } from 'react';

import { LockKey, LockSimple } from '../../components/icons.js';
import { Notice, failureSentence, useFailure, type OwnReasons } from '../../components/index.js';
import {
  KeyProblem,
  PASSPHRASES_DIFFER,
  WRONG_PASSPHRASE,
  changePassphrase,
  passphraseCheck,
} from '../../keys/actions.js';
import { useKeys } from '../../keys/KeysProvider.js';
import { PassphraseField } from '../../keys/PassphraseField.js';
import { useServers } from '../../servers/index.js';
import { Unavailable } from './settings-parts.js';

export const PASSPHRASE_CHANGED = 'Passphrase changed. Your recovery key still works.';

const OTHER_KEY: OwnReasons = {
  forbidden: 'This server holds another encryption key for your account.',
};

type Field = 'current' | 'next' | 'confirmation';

const fieldOf = (message: string): Field | null => {
  if (message === WRONG_PASSPHRASE) return 'current';
  if (message === PASSPHRASES_DIFFER) return 'confirmation';
  return null;
};

export function EncryptionPanel(): ReactNode {
  const { active, clientOf } = useServers();
  const { state, kdf } = useKeys();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<{ readonly field: Field; readonly text: string } | null>(null);
  const { failure, report, note, clear } = useFailure();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  if (state.status !== 'unlocked') {
    return <Unavailable icon={LockSimple}>Unlock this server first.</Unavailable>;
  }
  const { owner } = state.keys;

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const client = active === null ? null : clientOf(active.id);
    if (client === null) return;
    const problem = passphraseCheck(next, confirmation);
    setDone(false);
    clear();
    if (problem !== null) {
      setError({ field: fieldOf(problem) ?? 'next', text: problem });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await changePassphrase(client, owner, current, next, kdf);
      setCurrent('');
      setNext('');
      setConfirmation('');
      setDone(true);
    } catch (cause) {
      if (!(cause instanceof KeyProblem)) {
        report(failureSentence('The passphrase could not be changed.', cause, OTHER_KEY));
        return;
      }
      const field = fieldOf(cause.message);
      if (field !== null) setError({ field, text: cause.message });
      else note(cause.message);
    } finally {
      setBusy(false);
    }
  };

  const problem = (field: Field): string | null => (error?.field === field ? error.text : null);
  return (
    <form
      onSubmit={(event) => void submit(event)}
      aria-label="Encryption"
      className="rumo-settings-block rumo-settings-form"
    >
      <p className="rumo-settings-note">
        The passphrase protects the key that encrypts your data. Other devices need the new one the
        next time they open this server. Key id <code>{state.keys.keyId.slice(0, 8)}</code>.
      </p>
      <div className="rumo-settings-form-card">
        {done ? <Notice tone="ok">{PASSPHRASE_CHANGED}</Notice> : null}
        {failure === null ? null : <Notice tone="danger">{failure.sentence}</Notice>}
        <PassphraseField
          label="Current passphrase"
          value={current}
          onChange={setCurrent}
          autoComplete="current-password"
          error={problem('current')}
        />
        <PassphraseField
          label="New passphrase"
          description="At least 14 characters."
          value={next}
          onChange={setNext}
          autoComplete="new-password"
          error={problem('next')}
        />
        <PassphraseField
          label="Confirm new passphrase"
          value={confirmation}
          onChange={setConfirmation}
          autoComplete="new-password"
          error={problem('confirmation')}
        />
        <div className="rumo-settings-actions">
          <Button
            type="submit"
            variant="default"
            color="var(--rumo-accent-text)"
            loading={busy}
            leftSection={<LockKey size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          >
            Change passphrase
          </Button>
        </div>
      </div>
    </form>
  );
}
