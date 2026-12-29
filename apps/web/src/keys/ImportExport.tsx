import { unlockKeys } from '@rumo/sealing';
import { Button, Stack, Text, TextInput, Title } from '@mantine/core';
import type { Keys } from '@rumo/sealing';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { GateActions, pressSubmit } from '../components/gate-parts.js';
import { CaretLeft, Check, Kanban, UploadSimple } from '../components/icons.js';
import { failureSentence, SilentReason, useSilentReason } from '../components/index.js';
import { Notice } from '../components/Notice.js';
import { featuresOf, useServers } from '../servers/index.js';
import { AccountKeyTaken, KEY_NOT_STORED, KeyProblem, WRONG_PASSPHRASE } from './actions.js';
import {
  ImportNotStarted,
  ImportStopped,
  importExportedRows,
  parseAccountExport,
  readExportFile,
  skippedOf,
  storeExportedSetup,
  totalsSentence,
  type AccountExport,
  type ImportTotals,
} from './account-import.js';
import { failureOf, notStartedSentence, stoppedSentence } from './import-failure.js';
import type { ImportProgressReport } from './import-progress.js';
import { ImportProgress } from './ImportProgress.js';
import { placedError } from './key-field.js';
import { useKeys } from './KeysProvider.js';
import { PassphraseField } from './PassphraseField.js';

interface Skipped {
  readonly keys: Keys;
  readonly totals: ImportTotals;
}

function SkippedResult(props: { readonly result: Skipped }): ReactNode {
  const { adopt } = useKeys();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Stack role="region" aria-label="Import an account export" gap="sm">
      <Title order={1}>Import an account export</Title>
      <Notice tone="warn">{totalsSentence(props.result.totals)}</Notice>
      <Text>
        Your key is restored. Skipped rows are ones this server did not accept. Importing the same
        file again in Settings, under Account, adds only what is missing.
      </Text>
      {error === null ? null : <Notice tone="danger">{error}</Notice>}
      <GateActions>
        <Button
          autoFocus
          loading={busy}
          leftSection={<Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          onClick={() => {
            setBusy(true);
            setError(null);
            void adopt(props.result.keys)
              .catch((cause: unknown) => setError(failureSentence(KEY_NOT_STORED, cause)))
              .finally(() => setBusy(false));
          }}
        >
          Done
        </Button>
      </GateActions>
    </Stack>
  );
}

type Step = 'read' | 'unlock' | 'store' | 'rows' | 'adopt';
type FocusTarget = 'file' | 'passphrase' | 'board' | 'import';

const targetAfter = (step: Step, cause: unknown): FocusTarget => {
  if (step === 'read') return 'file';
  if (step === 'unlock') return 'passphrase';
  if (step === 'adopt') return 'board';
  if (
    cause instanceof ImportStopped &&
    (cause.failure.next === 'none' || cause.failure.next === 'update')
  )
    return 'board';
  return 'import';
};

export function ImportExport(props: {
  readonly owner: string;
  readonly onBack: () => void;
}): ReactNode {
  const { active, clientOf, connectionOf } = useServers();
  const { adopt, reinspect } = useKeys();
  const form = useRef<HTMLFormElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const boardButton = useRef<HTMLButtonElement>(null);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [skipped, setSkipped] = useState<Skipped | null>(null);
  const [restored, setRestored] = useState<Keys | null>(null);
  const [progress, setProgress] = useState<ImportProgressReport | null>(null);
  const silent = useSilentReason('Import');
  const silentId = useId();

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const client = active === null ? null : clientOf(active.id);
    if (active === null || client === null || file === null || silent !== null) return;
    setBusy(true);
    setError(null);
    let stored = restored;
    let step: Step = 'read';
    try {
      const exported: AccountExport = parseAccountExport(
        await readExportFile(file),
        props.owner,
        featuresOf(connectionOf(active.id)),
      );
      step = 'unlock';
      const keys = await unlockKeys(props.owner, exported.setup, {
        kind: 'passphrase',
        passphrase,
      }).catch(() => {
        throw new KeyProblem(WRONG_PASSPHRASE);
      });
      step = 'store';
      await storeExportedSetup(client, exported).catch((cause: unknown) => {
        throw restored !== null && cause instanceof ImportNotStarted
          ? new ImportStopped(cause.cause)
          : cause;
      });
      stored = keys;
      step = 'rows';
      const totals = await importExportedRows(client, exported, setProgress);
      if (skippedOf(totals) > 0) setSkipped({ keys, totals });
      else {
        step = 'adopt';
        await adopt(keys).catch((cause: unknown) => {
          throw new KeyProblem(failureSentence(KEY_NOT_STORED, cause));
        });
      }
    } catch (cause) {
      setError(
        cause instanceof KeyProblem
          ? cause.message
          : (stored === null ? notStartedSentence : stoppedSentence)(failureOf(cause)),
      );
      if (stored !== null) setRestored(stored);
      if (cause instanceof AccountKeyTaken) reinspect();
      setFocusTarget(targetAfter(step, cause));
    } finally {
      setProgress(null);
      setBusy(false);
    }
  };

  useEffect(() => {
    if (busy || focusTarget === null) return;
    const target = {
      file: () => form.current?.querySelector<HTMLInputElement>('input[type="file"]'),
      passphrase: () => form.current?.querySelector<HTMLInputElement>('input[type="password"]'),
      board: () => boardButton.current,
      import: () => importButton.current,
    }[focusTarget]();
    target?.focus();
    setFocusTarget(null);
  }, [busy, focusTarget]);

  const placed = placedError(error);

  if (skipped !== null) return <SkippedResult result={skipped} />;

  return (
    <form
      ref={form}
      onSubmit={(event) => void submit(event)}
      onKeyDown={pressSubmit}
      aria-label="Import an account export"
    >
      <Stack gap="sm">
        <Title order={1}>Import an account export</Title>
        <Text>
          Choose the export file and enter the passphrase it was protected with. Your key and your
          data are restored.
        </Text>
        <TextInput
          type="file"
          label="Account export file"
          onChange={(event) => setFile(event.currentTarget.files?.item(0) ?? null)}
        />
        <PassphraseField
          label="Passphrase of the export"
          value={passphrase}
          onChange={setPassphrase}
          autoComplete="current-password"
          error={placed.at('passphrase')}
        />
        {placed.elsewhere === null ? null : <Notice tone="danger">{placed.elsewhere}</Notice>}
        {restored === null ? null : (
          <Text>
            Your key is restored on this server. You can also open the board now and import the same
            file later in Settings, under Account.
          </Text>
        )}
        <SilentReason id={silentId} reason={silent} />
        <GateActions keys>
          <Button
            ref={importButton}
            type="submit"
            loading={busy}
            disabled={file === null || passphrase === '' || opening || silent !== null}
            aria-describedby={silent === null ? undefined : silentId}
            leftSection={
              <UploadSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
            }
          >
            Import
          </Button>
        </GateActions>
        <GateActions>
          {restored === null ? (
            <Button
              variant="subtle"
              color="var(--rumo-text)"
              size="xs"
              disabled={busy}
              leftSection={
                <CaretLeft size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
              }
              onClick={props.onBack}
            >
              Back
            </Button>
          ) : (
            <Button
              ref={boardButton}
              variant="subtle"
              color="var(--rumo-text)"
              size="xs"
              loading={opening}
              disabled={busy}
              leftSection={<Kanban size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
              onClick={() => {
                setOpening(true);
                setError(null);
                void adopt(restored)
                  .catch((cause: unknown) => setError(failureSentence(KEY_NOT_STORED, cause)))
                  .finally(() => setOpening(false));
              }}
            >
              Open the board
            </Button>
          )}
        </GateActions>
        <ImportProgress progress={progress} />
      </Stack>
    </form>
  );
}
