import { unlockKeys } from '@rumo/sealing';
import { Button, Stack, Text, TextInput, Title } from '@mantine/core';
import type { Keys } from '@rumo/sealing';
import { useState, type FormEvent, type ReactNode } from 'react';

import { messageOf } from '../auth/messages.js';
import { CaretLeft, Check, Kanban, UploadSimple } from '../components/icons.js';
import { Notice } from '../components/Notice.js';
import { featuresOf, useServers } from '../servers/index.js';
import { AccountKeyTaken, KeyProblem, WRONG_PASSPHRASE } from './actions.js';
import {
  importExportedRows,
  parseAccountExport,
  skippedOf,
  storeExportedSetup,
  totalsSentence,
  type AccountExport,
  type ImportTotals,
} from './account-import.js';
import { useKeys } from './KeysProvider.js';
import { PassphraseField } from './PassphraseField.js';

interface Skipped {
  readonly keys: Keys;
  readonly totals: ImportTotals;
}

function SkippedResult(props: { readonly result: Skipped }): ReactNode {
  const { adopt } = useKeys();
  const [busy, setBusy] = useState(false);
  return (
    <Stack role="region" aria-label="Import an account export" maw={480} mx="auto" p="md" gap="sm">
      <Title order={1}>Import an account export</Title>
      <Notice tone="warn">{totalsSentence(props.result.totals)}</Notice>
      <Text>
        Your key is restored. Skipped rows are ones this server did not accept. Importing the same
        file again in Settings, under Account, adds only what is missing.
      </Text>
      <Button
        autoFocus
        loading={busy}
        leftSection={<Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        onClick={() => {
          setBusy(true);
          void adopt(props.result.keys).finally(() => setBusy(false));
        }}
      >
        Done
      </Button>
    </Stack>
  );
}

export function ImportExport(props: {
  readonly owner: string;
  readonly onBack: () => void;
}): ReactNode {
  const { active, clientOf, connectionOf } = useServers();
  const { adopt, reinspect } = useKeys();
  const [file, setFile] = useState<File | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [skipped, setSkipped] = useState<Skipped | null>(null);
  const [restored, setRestored] = useState<Keys | null>(null);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const client = active === null ? null : clientOf(active.id);
    if (active === null || client === null || file === null) return;
    setBusy(true);
    setError(null);
    let stored = restored;
    try {
      const exported: AccountExport = parseAccountExport(
        await file.text(),
        props.owner,
        featuresOf(connectionOf(active.id)),
      );
      const keys = await unlockKeys(props.owner, exported.setup, {
        kind: 'passphrase',
        passphrase,
      }).catch(() => {
        throw new KeyProblem(WRONG_PASSPHRASE);
      });
      await storeExportedSetup(client, exported);
      stored = keys;
      const totals = await importExportedRows(client, exported);
      if (skippedOf(totals) > 0) setSkipped({ keys, totals });
      else await adopt(keys);
    } catch (cause) {
      setError(cause instanceof KeyProblem ? cause.message : messageOf(cause));
      if (stored !== null) setRestored(stored);
      if (cause instanceof AccountKeyTaken) reinspect();
    } finally {
      setBusy(false);
    }
  };

  if (skipped !== null) return <SkippedResult result={skipped} />;

  return (
    <form onSubmit={(event) => void submit(event)} aria-label="Import an account export">
      <Stack maw={480} mx="auto" p="md" gap="sm">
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
        />
        {error === null ? null : <Notice tone="danger">{error}</Notice>}
        {restored === null ? null : (
          <Text>
            Your key is restored on this server. You can also open the board now and import the same
            file later in Settings, under Account.
          </Text>
        )}
        <Button
          type="submit"
          loading={busy}
          disabled={file === null || passphrase === '' || opening}
          leftSection={<UploadSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        >
          Import
        </Button>
        {restored === null ? (
          <Button
            variant="subtle"
            leftSection={<CaretLeft size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            onClick={props.onBack}
          >
            Back
          </Button>
        ) : (
          <Button
            variant="subtle"
            loading={opening}
            disabled={busy}
            leftSection={<Kanban size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            onClick={() => {
              setOpening(true);
              void adopt(restored).finally(() => setOpening(false));
            }}
          >
            Open the board
          </Button>
        )}
      </Stack>
    </form>
  );
}
