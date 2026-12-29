import { Button, Checkbox, Stack, Text, Textarea, Title } from '@mantine/core';
import type { Keys } from '@rumo/sealing';
import { useId, useState, type FormEvent, type ReactNode } from 'react';

import { describedBy } from '../components/described-by.js';
import { GateCard } from '../components/GateCard.js';
import { GateActions, GateLink, pressSubmit } from '../components/gate-parts.js';
import { Check, Copy } from '../components/icons.js';
import { Notice } from '../components/Notice.js';
import { usePageTitle } from '../components/page-title.js';
import { failureSentence } from '../components/request-failure.js';
import { SilentReason } from '../components/SilentReason.js';
import { useCopy } from '../components/use-copy.js';
import { useSilentReason } from '../components/use-silent-reason.js';
import { useServers } from '../servers/index.js';
import { ApiError } from '../session/index.js';
import { ALREADY_SET_UP, KEY_NOT_STORED, createAccountKey, passphraseCheck } from './actions.js';
import { SETUP_IMPORT_NOT_IN_APP } from './account-import.js';
import { ImportExport } from './ImportExport.js';
import { placedError } from './key-field.js';
import { useKeys } from './KeysProvider.js';
import { PASSPHRASE_HINT, PassphraseField } from './PassphraseField.js';

const NOT_SET_UP = 'Encryption was not set up.';
const TICK_FIRST =
  'Tick the box first: setting up again on an account that has a key locks you out of it.';
const STORE_FIRST = 'Confirm that you stored the recovery key.';

interface Created {
  readonly keys: Keys;
  readonly recoveryKey: string;
}

function RecoveryStep(props: { readonly created: Created }): ReactNode {
  const { adopt } = useKeys();
  const [stored, setStored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { state, copy } = useCopy(props.created.recoveryKey);
  const silent = useSilentReason('Done');
  const silentId = useId();
  return (
    <Stack role="region" aria-label="Save your recovery key" gap="sm">
      <Title order={1}>Your recovery key</Title>
      <Notice tone="warn">
        This key is shown once. It is the only way back in if you forget the passphrase, so keep it
        somewhere safe.
      </Notice>
      <div className="rumo-gate-key">
        <Textarea label="Recovery key" value={props.created.recoveryKey} readOnly autosize />
        <Button
          variant="default"
          leftSection={
            state === 'copied' ? (
              <Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
            ) : (
              <Copy size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
            )
          }
          onClick={copy}
        >
          Copy key
        </Button>
      </div>
      {state === 'refused' ? (
        <Notice tone="danger">
          The browser did not allow copying. Select the key and copy it.
        </Notice>
      ) : null}
      <Checkbox
        label="I have stored the recovery key"
        checked={stored}
        onChange={(event) => setStored(event.currentTarget.checked)}
      />
      {failure === null ? null : <Notice tone="danger">{failure}</Notice>}
      <SilentReason id={silentId} reason={silent} />
      <GateActions reason={stored ? null : STORE_FIRST} reasonId="recovery-key-reason">
        <Button
          disabled={!stored || silent !== null}
          aria-describedby={describedBy(
            silent === null ? null : silentId,
            stored ? null : 'recovery-key-reason',
          )}
          loading={busy}
          onClick={() => {
            setBusy(true);
            setFailure(null);
            adopt(props.created.keys)
              .catch((cause: unknown) => setFailure(failureSentence(KEY_NOT_STORED, cause)))
              .finally(() => setBusy(false));
          }}
        >
          Done
        </Button>
      </GateActions>
    </Stack>
  );
}

export function SetupScreen(props: { readonly owner: string }): ReactNode {
  const { active, clientOf, transportContext } = useServers();
  const inApp = transportContext.bridge !== null;
  const { kdf, reinspect } = useKeys();
  const [passphrase, setPassphrase] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [firstTime, setFirstTime] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const [importing, setImporting] = useState(false);
  const silent = useSilentReason('Continue');
  const silentId = useId();
  usePageTitle('Set up encryption');

  const placed = placedError(error);

  if (created !== null) {
    return (
      <GateCard server={active} mark="protect" wide>
        <RecoveryStep created={created} />
      </GateCard>
    );
  }
  if (importing) {
    return (
      <GateCard server={active} mark="protect">
        <ImportExport owner={props.owner} onBack={() => setImporting(false)} />
      </GateCard>
    );
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const client = active === null ? null : clientOf(active.id);
    if (client === null || silent !== null) return;
    const problem = passphraseCheck(passphrase, confirmation);
    if (problem !== null) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await createAccountKey(client, props.owner, passphrase, kdf);
      setCreated({ keys: result.keys, recoveryKey: result.recoveryKey });
    } catch (cause) {
      const conflict = cause instanceof ApiError && cause.status === 409;
      setError(conflict ? ALREADY_SET_UP : failureSentence(NOT_SET_UP, cause));
      if (conflict) reinspect();
    } finally {
      setBusy(false);
    }
  };

  return (
    <GateCard server={active} mark="protect">
      <form
        onSubmit={(event) => void submit(event)}
        onKeyDown={pressSubmit}
        aria-label="Set up encryption"
      >
        <Stack gap="sm">
          <Title order={1}>Set up encryption</Title>
          <Text>
            Everything you write is encrypted on this device before it reaches the server. Choose a
            passphrase to protect the key.
          </Text>
          <PassphraseField
            label="Passphrase"
            value={passphrase}
            onChange={setPassphrase}
            autoComplete="new-password"
            description={PASSPHRASE_HINT}
            error={placed.at('passphrase')}
          />
          <PassphraseField
            label="Confirm passphrase"
            value={confirmation}
            onChange={setConfirmation}
            autoComplete="new-password"
            error={placed.at('confirmation')}
          />
          <Checkbox
            label="This is the first time I set up encryption for this account"
            checked={firstTime}
            onChange={(event) => setFirstTime(event.currentTarget.checked)}
          />
          {placed.elsewhere === null ? null : <Notice tone="danger">{placed.elsewhere}</Notice>}
          <SilentReason id={silentId} reason={silent} />
          <GateActions reason={firstTime ? null : TICK_FIRST} reasonId="set-up-reason">
            <Button
              type="submit"
              loading={busy}
              disabled={!firstTime || silent !== null}
              aria-describedby={describedBy(
                silent === null ? null : silentId,
                firstTime ? null : 'set-up-reason',
              )}
            >
              Continue
            </Button>
          </GateActions>
          {inApp ? (
            <Text c="dimmed">{SETUP_IMPORT_NOT_IN_APP}</Text>
          ) : (
            <GateLink onClick={() => setImporting(true)}>Import an account export instead</GateLink>
          )}
        </Stack>
      </form>
    </GateCard>
  );
}
