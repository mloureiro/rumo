import { Button, Checkbox, Stack, Text, Textarea, Title } from '@mantine/core';
import type { Keys } from '@rumo/sealing';
import { useState, type FormEvent, type ReactNode } from 'react';

import { GateCard } from '../components/GateCard.js';
import { ArrowRight, Check, Copy, UploadSimple } from '../components/icons.js';
import { Notice } from '../components/Notice.js';
import { usePageTitle } from '../components/page-title.js';
import { failureSentence } from '../components/request-failure.js';
import { useCopy } from '../components/use-copy.js';
import { useServers } from '../servers/index.js';
import { ApiError } from '../session/index.js';
import { ALREADY_SET_UP, KEY_NOT_STORED, createAccountKey, passphraseCheck } from './actions.js';
import { SETUP_IMPORT_NOT_IN_APP } from './account-import.js';
import { ImportExport } from './ImportExport.js';
import { useKeys } from './KeysProvider.js';
import { PassphraseField } from './PassphraseField.js';

const NOT_SET_UP = 'Encryption was not set up.';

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
  return (
    <Stack role="region" aria-label="Save your recovery key" gap="sm">
      <Title order={1}>Your recovery key</Title>
      <Notice tone="warn">
        This key is shown once. It is the only way back in if you forget the passphrase, so keep it
        somewhere safe.
      </Notice>
      <Textarea
        className="rumo-gate-key"
        label="Recovery key"
        value={props.created.recoveryKey}
        readOnly
        autosize
      />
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
      <Button
        disabled={!stored}
        loading={busy}
        leftSection={<Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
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
  usePageTitle('Set up encryption');

  if (created !== null) {
    return (
      <GateCard server={active}>
        <RecoveryStep created={created} />
      </GateCard>
    );
  }
  if (importing) {
    return (
      <GateCard server={active}>
        <ImportExport owner={props.owner} onBack={() => setImporting(false)} />
      </GateCard>
    );
  }

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const client = active === null ? null : clientOf(active.id);
    if (client === null) return;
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
    <GateCard server={active}>
      <form onSubmit={(event) => void submit(event)} aria-label="Set up encryption">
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
          />
          <PassphraseField
            label="Confirm passphrase"
            value={confirmation}
            onChange={setConfirmation}
            autoComplete="new-password"
          />
          <Checkbox
            label="This is the first time I set up encryption for this account"
            checked={firstTime}
            onChange={(event) => setFirstTime(event.currentTarget.checked)}
          />
          {error === null ? null : <Notice tone="danger">{error}</Notice>}
          <Button
            type="submit"
            loading={busy}
            disabled={!firstTime}
            leftSection={<ArrowRight size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          >
            Continue
          </Button>
          {inApp ? (
            <Text c="dimmed">{SETUP_IMPORT_NOT_IN_APP}</Text>
          ) : (
            <Button
              variant="subtle"
              leftSection={
                <UploadSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
              }
              onClick={() => setImporting(true)}
            >
              Import an account export instead
            </Button>
          )}
        </Stack>
      </form>
    </GateCard>
  );
}
