import { Button } from '@mantine/core';
import { useId, useState, type FormEvent, type ReactNode } from 'react';

import { LockKey, LockSimple, LockSimpleOpen } from '../../components/icons.js';
import { Notice, failureSentence, useFailure } from '../../components/index.js';
import {
  KeyProblem,
  PASSPHRASES_DIFFER,
  WHEN_OTHER_KEY,
  WRONG_PASSPHRASE,
  changePassphrase,
  passphraseCheck,
} from '../../keys/actions.js';
import { useKeys } from '../../keys/KeysProvider.js';
import { useLock } from '../../keys/index.js';
import { PassphraseField } from '../../keys/PassphraseField.js';
import { useServers } from '../../servers/index.js';
import { SettingsSection, Unavailable } from './settings-parts.js';

export const PASSPHRASE_CHANGED = 'Passphrase changed. Your recovery key still works.';
export const LOCK_REMOVES =
  'Lock removes the key, the cached data, pending changes and drafts from this device.';
export const LOCK_REMOVES_OF_SERVER =
  "Lock removes this server's key, cached data and drafts from this device.";

type Field = 'current' | 'next' | 'confirmation';

const fieldOf = (message: string): Field | null => {
  if (message === WRONG_PASSPHRASE) return 'current';
  if (message === PASSPHRASES_DIFFER) return 'confirmation';
  return null;
};

export function EncryptionPanel(): ReactNode {
  const { active, clientOf, servers } = useServers();
  const { state, kdf } = useKeys();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<{ readonly field: Field; readonly text: string } | null>(null);
  const { failure, report, note, clear } = useFailure();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const locking = useLock();
  const lockHeading = useId();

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
        report(failureSentence('The passphrase could not be changed.', cause, WHEN_OTHER_KEY));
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
    <div className="rumo-settings-block">
      <SettingsSection
        id={lockHeading}
        icon={LockSimpleOpen}
        title="Unlocked on this device"
        help={servers.length > 1 ? LOCK_REMOVES_OF_SERVER : LOCK_REMOVES}
        action={
          <Button
            variant="default"
            loading={locking.busy}
            leftSection={<LockSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            onClick={locking.lock}
          >
            Lock
          </Button>
        }
      >
        {locking.failure === null ? null : (
          <Notice tone="danger">{locking.failure.sentence}</Notice>
        )}
      </SettingsSection>
      <form
        onSubmit={(event) => void submit(event)}
        aria-label="Encryption"
        className="rumo-settings-sheet"
      >
        <div className="rumo-settings-sheet-body">
          <p className="rumo-settings-note">
            The passphrase protects the key that encrypts your data. Other devices need the new one
            the next time they open this server. Key id <code>{state.keys.keyId.slice(0, 8)}</code>.
          </p>
        </div>
        <div className="rumo-settings-sheet-body rumo-settings-fields">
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
    </div>
  );
}
