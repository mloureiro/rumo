import { Button, Stack, Text, TextInput, Title } from '@mantine/core';
import { useId, useState, type FormEvent, type ReactNode } from 'react';

import { GateCard } from '../components/GateCard.js';
import { FieldFailure } from '../components/FieldFailure.js';
import {
  GATE_FIELD_ORDER,
  GateActions,
  GateLink,
  GateSignOut,
  pressSubmit,
} from '../components/gate-parts.js';
import { CaretLeft, LockSimpleOpen } from '../components/icons.js';
import { Notice } from '../components/Notice.js';
import { usePageTitle } from '../components/page-title.js';
import { failureSentence, type OwnReasons } from '../components/request-failure.js';
import { SilentReason } from '../components/SilentReason.js';
import { useSilentReason } from '../components/use-silent-reason.js';
import { useServers } from '../servers/index.js';
import {
  KeyProblem,
  WHEN_OTHER_KEY,
  passphraseCheck,
  unlockWithPassphrase,
  unlockWithRecoveryKey,
} from './actions.js';
import { placedError } from './key-field.js';
import { useKeys } from './KeysProvider.js';
import { PASSPHRASE_HINT, PassphraseField } from './PassphraseField.js';

const NOT_UNLOCKED = 'Your data was not unlocked.';
const PASSPHRASE_NOT_SET = 'The new passphrase was not set.';
function useUnlock(owner: string, lead: string, own: OwnReasons = {}) {
  const { active, clientOf } = useServers();
  const { adopt } = useKeys();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (work: (client: NonNullable<ReturnType<typeof clientOf>>) => Promise<void>) => {
    const client = active === null ? null : clientOf(active.id);
    if (client === null) return;
    setBusy(true);
    setError(null);
    try {
      await work(client);
    } catch (cause) {
      setError(cause instanceof KeyProblem ? cause.message : failureSentence(lead, cause, own));
    } finally {
      setBusy(false);
    }
  };
  return { owner, error, setError, busy, run, adopt };
}

function PassphraseForm(props: {
  readonly owner: string;
  readonly onRecovery: () => void;
}): ReactNode {
  const { owner, error, busy, run, adopt } = useUnlock(props.owner, NOT_UNLOCKED);
  const placed = placedError(error);
  const [passphrase, setPassphrase] = useState('');
  const silent = useSilentReason('Unlock');
  const silentId = useId();
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (silent !== null) return;
    void run(async (client) => {
      const unlocked = await unlockWithPassphrase(client, owner, passphrase);
      await adopt(unlocked.keys, unlocked.dataKey);
    });
  };
  return (
    <form onSubmit={submit} onKeyDown={pressSubmit} aria-label="Unlock">
      <Stack gap="sm">
        <Title order={1}>Enter your passphrase</Title>
        <Text>Your data is encrypted. Enter the passphrase to read it on this device.</Text>
        <PassphraseField
          label="Passphrase"
          value={passphrase}
          onChange={setPassphrase}
          autoComplete="current-password"
          autoFocus
          error={placed.at('passphrase')}
        />
        {placed.elsewhere === null ? null : <Notice tone="danger">{placed.elsewhere}</Notice>}
        <SilentReason id={silentId} reason={silent} />
        <GateActions keys>
          <Button
            type="submit"
            loading={busy}
            disabled={silent !== null}
            aria-describedby={silent === null ? undefined : silentId}
            leftSection={
              <LockSimpleOpen size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
            }
          >
            Unlock
          </Button>
        </GateActions>
        <GateLink onClick={props.onRecovery}>Use a recovery key instead</GateLink>
        <GateSignOut />
      </Stack>
    </form>
  );
}

function RecoveryForm(props: { readonly owner: string; readonly onBack: () => void }): ReactNode {
  const { kdf } = useKeys();
  const { owner, error, setError, busy, run, adopt } = useUnlock(
    props.owner,
    PASSPHRASE_NOT_SET,
    WHEN_OTHER_KEY,
  );
  const placed = placedError(error);
  const recoveryProblem = placed.at('recovery-key');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const silent = useSilentReason('Set passphrase and open');
  const silentId = useId();
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (silent !== null) return;
    const problem = passphraseCheck(passphrase, confirmation);
    if (problem !== null) {
      setError(problem);
      return;
    }
    void run(async (client) =>
      adopt(await unlockWithRecoveryKey(client, owner, recoveryKey, passphrase, kdf)),
    );
  };
  return (
    <form onSubmit={submit} onKeyDown={pressSubmit} aria-label="Recover with a recovery key">
      <Stack gap="sm">
        <Title order={1}>Use your recovery key</Title>
        <Text>
          Choose a new passphrase. The recovery key opens your data only together with it.
        </Text>
        <TextInput
          className="rumo-gate-mono"
          label="Recovery key"
          inputWrapperOrder={GATE_FIELD_ORDER}
          {...(recoveryProblem === null
            ? {}
            : {
                error: <FieldFailure reason={recoveryProblem} />,
                errorProps: { role: 'alert' },
              })}
          value={recoveryKey}
          onChange={(event) => setRecoveryKey(event.currentTarget.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <PassphraseField
          label="New passphrase"
          value={passphrase}
          onChange={setPassphrase}
          autoComplete="new-password"
          description={PASSPHRASE_HINT}
          error={placed.at('passphrase')}
        />
        <PassphraseField
          label="Confirm new passphrase"
          value={confirmation}
          onChange={setConfirmation}
          autoComplete="new-password"
          error={placed.at('confirmation')}
        />
        {placed.elsewhere === null ? null : <Notice tone="danger">{placed.elsewhere}</Notice>}
        <SilentReason id={silentId} reason={silent} />
        <GateActions keys>
          <Button
            type="submit"
            loading={busy}
            disabled={silent !== null}
            aria-describedby={silent === null ? undefined : silentId}
          >
            Set passphrase and open
          </Button>
        </GateActions>
        <GateActions>
          <Button
            variant="subtle"
            color="var(--rumo-text)"
            size="xs"
            leftSection={<CaretLeft size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />}
            onClick={props.onBack}
          >
            Back
          </Button>
        </GateActions>
      </Stack>
    </form>
  );
}

export function UnlockScreen(props: { readonly owner: string }): ReactNode {
  const [recovering, setRecovering] = useState(false);
  const { active } = useServers();
  usePageTitle('Unlock');
  return (
    <GateCard server={active} mark="locked" wide={recovering}>
      {recovering ? (
        <RecoveryForm owner={props.owner} onBack={() => setRecovering(false)} />
      ) : (
        <PassphraseForm owner={props.owner} onRecovery={() => setRecovering(true)} />
      )}
    </GateCard>
  );
}
