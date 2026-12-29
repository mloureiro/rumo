import { passphraseProblem } from '@rumo/sealing';
import { Button } from '@mantine/core';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { LockSimple, LockSimpleOpen } from '../../components/icons.js';
import {
  Notice,
  SilentReason,
  failureSentence,
  useFailure,
  useSilentReason,
} from '../../components/index.js';
import {
  KeyProblem,
  PASSPHRASES_DIFFER,
  WHEN_OTHER_KEY,
  WRONG_PASSPHRASE,
  changePassphrase,
} from '../../keys/actions.js';
import { useKeys } from '../../keys/KeysProvider.js';
import { useLock } from '../../keys/index.js';
import { PassphraseField } from '../../keys/PassphraseField.js';
import { useServers } from '../../servers/index.js';
import { KeyFacts } from './KeyFacts.js';
import { SettingsSection, Unavailable } from './settings-parts.js';

export const PASSPHRASE_CHANGED = 'Passphrase changed. Your recovery key still works.';
export const LOCK_REMOVES =
  'Lock removes the key, the cached data, pending changes and drafts from this device.';
export const LOCK_REMOVES_OF_SERVER =
  "Lock removes this server's key, cached data and drafts from this device.";

export const CURRENT_MISSING = 'Enter your current passphrase.';
export const CONFIRMATION_MISSING = 'Confirm the new passphrase.';

type Field = 'current' | 'next' | 'confirmation';
type Errors = Partial<Record<Field, string>>;

const fieldOf = (message: string): Field | null => {
  if (message === WRONG_PASSPHRASE) return 'current';
  if (message === PASSPHRASES_DIFFER) return 'confirmation';
  return null;
};

const problemsOf = (current: string, next: string, confirmation: string): Errors => {
  const errors: Errors = {};
  if (current === '') errors.current = CURRENT_MISSING;
  const weak = passphraseProblem(next);
  if (weak !== null) errors.next = weak;
  if (confirmation === '') errors.confirmation = CONFIRMATION_MISSING;
  else if (confirmation !== next) errors.confirmation = PASSPHRASES_DIFFER;
  return errors;
};

export function EncryptionPanel(): ReactNode {
  const { active, clientOf, servers } = useServers();
  const { state, kdf } = useKeys();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const form = useRef<HTMLFormElement>(null);
  const [rejected, setRejected] = useState(0);
  useEffect(() => {
    if (rejected > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [rejected]);
  const { failure, report, note, clear } = useFailure();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const locking = useLock();
  const lockHeading = useId();
  const silent = useSilentReason('Change passphrase');
  const silentId = useId();

  if (state.status !== 'unlocked') {
    return <Unavailable icon={LockSimple}>Unlock this server first.</Unavailable>;
  }
  const { owner } = state.keys;

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const client = active === null ? null : clientOf(active.id);
    if (client === null || silent !== null) return;
    const found = problemsOf(current, next, confirmation);
    setDone(false);
    clear();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setRejected((previous) => previous + 1);
      return;
    }
    setBusy(true);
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
      if (field !== null) {
        setErrors({ [field]: cause.message });
        setRejected((previous) => previous + 1);
      } else note(cause.message);
    } finally {
      setBusy(false);
    }
  };

  const problem = (field: Field): string | null => errors[field] ?? null;
  return (
    <div className="rumo-settings-block">
      <SettingsSection
        icon={LockSimpleOpen}
        id={lockHeading}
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
      <KeyFacts keyId={state.keys.keyId} />
      <form
        ref={form}
        noValidate
        onSubmit={(event) => void submit(event)}
        aria-label="Encryption"
        className="rumo-settings-section rumo-settings-card"
      >
        <div className="rumo-settings-section-head">
          <h2>Change passphrase</h2>
        </div>
        <p className="rumo-settings-note">
          The passphrase protects the key that encrypts your data. Other devices need the new one
          the next time they open this server.
        </p>
        <div className="rumo-settings-fields">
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
          <SilentReason id={silentId} reason={silent} />
          <div className="rumo-settings-actions">
            <Button
              type="submit"
              variant="default"
              className="rumo-button-accent"
              loading={busy}
              disabled={silent !== null}
              aria-describedby={silent === null ? undefined : silentId}
            >
              Change passphrase
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
