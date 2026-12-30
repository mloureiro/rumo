import { deleteClientAccountRoute } from '@rumo/contract';
import { Button, TextInput } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react';

import { downloadText } from '../../components/download.js';
import { GATE_FIELD_ORDER } from '../../components/gate-parts.js';
import { DownloadSimple, Trash, UploadSimple } from '../../components/icons.js';
import {
  Notice,
  SilentReason,
  failureSentence,
  useFailure,
  useSilentReason,
  type OwnReasons,
} from '../../components/index.js';
import { useClock, useNow } from '../../time/clock.js';
import { agoText, fullDateText, parseTime } from '../../time/format.js';
import { KeyProblem } from '../../keys/actions.js';
import {
  IMPORT_NOT_IN_APP,
  importExportedRows,
  parseAccountExport,
  readExportFile,
  skippedOf,
  totalsSentence,
  type ImportedTable,
} from '../../keys/account-import.js';
import type { ImportProgressReport } from '../../keys/import-progress.js';
import { failureOf, stoppedSentence } from '../../keys/import-failure.js';
import { ImportProgress } from '../../keys/ImportProgress.js';
import { ImportResult } from '../../keys/ImportResult.js';
import { useKeys } from '../../keys/KeysProvider.js';
import { LAST_EXPORT_SETTING, settingAt, usePage, useSettings } from '../../pages/index.js';
import { notOffered, useServers } from '../../servers/index.js';
import { EXPORT_FILE, EXPORT_MEDIA_TYPE, buildAccountExport } from './account-export.js';
import { deletionSummary } from './account-model.js';
import { ACCOUNT_SUMMARY_KEY, useAccountSummary } from './account-summary-data.js';
import { AccountSummary } from './AccountSummary.js';
import { DangerButton, FormModal, SettingsSection, Unavailable } from './settings-parts.js';

const ICON = 'var(--rumo-icon-md)';

export const IMPORT_ONLY_ADDS = 'Import only adds what is missing. Nothing here is replaced.';
export const OTHER_KEY = 'This file was exported with a different encryption key.';
export const EXPORT_FAILED = 'The export could not be saved.';
export const EXPORT_REASONS: OwnReasons = {
  missing: 'A newer export replaced this one, or it ran too long: export again.',
  unreadable: 'Nothing was saved: export again.',
};

export const EXPORT_SAVED = 'The export was saved. It holds your data sealed with your key.';
export const EXPORT_DATE_LOST = 'The date of this export could not be kept.';

function LastExport(): ReactNode {
  const settings = useSettings()?.settings;
  const now = useNow();
  const stored = settings === undefined ? undefined : settingAt(settings, LAST_EXPORT_SETTING);
  const at = typeof stored === 'string' ? parseTime(stored) : null;
  if (at === null) return null;
  return (
    <p className="rumo-last-export">
      <DownloadSimple size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      <code>{EXPORT_FILE}</code>
      <time dateTime={new Date(at).toISOString()} title={fullDateText(at)}>
        Last export {agoText(at, now)}
      </time>
    </p>
  );
}

function DataSection(): ReactNode {
  const page = usePage();
  const { active, clientOf, connectionOf, transportContext } = useServers();
  const inApp = transportContext.bridge !== null;
  const clock = useClock();
  const settings = useSettings({ inlineError: true });
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'export' | 'import' | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [imported, setImported] = useState<readonly ImportedTable[]>([]);
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState<ImportProgressReport | null>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const [importEnded, setImportEnded] = useState(false);
  const silent = useSilentReason('Export');
  const silentId = useId();
  useEffect(() => {
    if (!importEnded || busy !== null) return;
    importButton.current?.focus();
    setImportEnded(false);
  }, [importEnded, busy]);
  if (page === null || active === null) return null;
  const offered = page.features.includes('board-export');
  const view = connectionOf(active.id);
  const serverVersion = 'server' in view ? view.server.server.version : 'unknown';

  const run = (
    kind: 'export' | 'import',
    work: () => Promise<{ tone: 'ok' | 'warn'; text: string }>,
    sentenceOf: (cause: unknown) => string,
  ): void => {
    setBusy(kind);
    setMessage(null);
    setError(null);
    setImported([]);
    work()
      .then(setMessage, (cause: unknown) =>
        setError(cause instanceof KeyProblem ? cause.message : sentenceOf(cause)),
      )
      .finally(() => {
        if (kind === 'import')
          void queryClient.invalidateQueries({ queryKey: [...page.base, ACCOUNT_SUMMARY_KEY] });
        setProgress(null);
        setBusy(null);
        setImportEnded(kind === 'import');
      });
  };

  const exportAccount = (): void =>
    run(
      'export',
      async () => {
        const startedAt = new Date(clock());
        const text = await buildAccountExport(page, page.keys.owner, serverVersion, startedAt);
        downloadText(EXPORT_FILE, text, EXPORT_MEDIA_TYPE);
        const dated =
          settings?.offered !== true ||
          (await settings.set(LAST_EXPORT_SETTING, startedAt.toISOString()).then(
            () => true,
            () => false,
          ));
        return { tone: 'ok', text: dated ? EXPORT_SAVED : `${EXPORT_SAVED} ${EXPORT_DATE_LOST}` };
      },
      (cause) => failureSentence(EXPORT_FAILED, cause, EXPORT_REASONS),
    );

  const importAccount = (event: ChangeEvent<HTMLInputElement>): void => {
    const chosen = event.currentTarget.files?.item(0) ?? null;
    event.currentTarget.value = '';
    const client = clientOf(active.id);
    if (chosen === null || client === null || silent !== null) return;
    run(
      'import',
      async () => {
        const exported = parseAccountExport(
          await readExportFile(chosen),
          page.keys.owner,
          page.features,
        );
        if (exported.setup.keyId !== page.keys.keyId) throw new KeyProblem(OTHER_KEY);
        const totals = await importExportedRows(client, exported, setProgress);
        setImported(totals.tables);
        return { tone: skippedOf(totals) > 0 ? 'warn' : 'ok', text: totalsSentence(totals) };
      },
      (cause) => stoppedSentence(failureOf(cause)),
    );
  };

  return (
    <SettingsSection id="rumo-account-data" title="Your data">
      {offered ? (
        <>
          <LastExport />
          <p className="rumo-settings-note">
            The file holds everything sealed with your key.
            {inApp ? null : ' Import adds what the account does not have yet.'}
          </p>
          {message === null ? null : <Notice tone={message.tone}>{message.text}</Notice>}
          <ImportResult tables={imported} />
          {error === null ? null : <Notice tone="danger">{error}</Notice>}
          {inApp ? (
            <div className="rumo-settings-import-line">
              <Unavailable>{IMPORT_NOT_IN_APP}</Unavailable>
            </div>
          ) : null}
          <SilentReason id={silentId} reason={silent} />
          <div className="rumo-settings-actions">
            {inApp ? null : (
              <Button
                ref={importButton}
                variant="default"
                loading={busy === 'import'}
                disabled={busy === 'export' || silent !== null}
                aria-describedby={silent === null ? undefined : silentId}
                leftSection={<UploadSimple size={ICON} weight="bold" aria-hidden="true" />}
                onClick={() => file.current?.click()}
              >
                Import
              </Button>
            )}
            <Button
              variant="default"
              className="rumo-button-accent"
              loading={busy === 'export'}
              disabled={busy === 'import' || silent !== null}
              aria-describedby={silent === null ? undefined : silentId}
              leftSection={<DownloadSimple size={ICON} weight="bold" aria-hidden="true" />}
              onClick={exportAccount}
            >
              Export
            </Button>
            {inApp ? null : (
              <input
                ref={file}
                type="file"
                hidden
                aria-label="Import file"
                onChange={importAccount}
              />
            )}
          </div>
          <ImportProgress progress={progress} note={IMPORT_ONLY_ADDS} />
        </>
      ) : (
        <Unavailable>{notOffered('board-export')}</Unavailable>
      )}
    </SettingsSection>
  );
}

function DeleteDialog(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
}): ReactNode {
  const page = usePage();
  const { active, recheck } = useServers();
  const { lock } = useKeys();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  const summary = useAccountSummary(props.opened);
  const silent = useSilentReason('Delete account');
  const silentId = useId();
  if (page === null || active === null) return null;
  const owner = page.keys.owner;

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (silent !== null) return;
    setBusy(true);
    clear();
    page
      .call(deleteClientAccountRoute, { username: typed })
      .then(async () => {
        props.onClose();
        await lock();
        recheck(active.id);
      })
      .catch((cause: unknown) =>
        report(failureSentence('The account could not be deleted.', cause)),
      )
      .finally(() => setBusy(false));
  };

  const counts = summary.data;
  const close = (): void => {
    clear();
    props.onClose();
  };
  return (
    <FormModal
      opened={props.opened}
      onClose={close}
      title="Delete account?"
      onSubmit={submit}
      fields={
        <>
          <p>
            This deletes <strong>{owner}</strong> and everything stored for it on this server. It
            cannot be undone. Export first if you want a copy.
          </p>
          {counts === undefined || counts === null ? null : (
            <Notice tone="danger">{deletionSummary(counts)}</Notice>
          )}
          <TextInput
            label="Type your username"
            description={`Type ${owner} to confirm.`}
            inputWrapperOrder={GATE_FIELD_ORDER}
            value={typed}
            onChange={(event) => setTyped(event.currentTarget.value)}
            data-autofocus
          />
        </>
      }
      notes={
        <>
          {failure === null ? null : <Notice tone="danger">{failure.sentence}</Notice>}
          <SilentReason id={silentId} reason={silent} />
        </>
      }
      footer={
        <Button
          type="submit"
          variant="subtle"
          color="var(--rumo-danger)"
          loading={busy}
          disabled={typed !== owner || silent !== null}
          aria-describedby={silent === null ? undefined : silentId}
          leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
        >
          Delete account
        </Button>
      }
    />
  );
}

export function AccountPanel(): ReactNode {
  const [deleting, setDeleting] = useState(false);
  return (
    <div className="rumo-settings-block">
      <AccountSummary />
      <DataSection />
      <SettingsSection id="rumo-account-delete" title="Delete account">
        <div className="rumo-settings-allow">
          <p className="rumo-settings-note">
            Removes the account and all of its data from this server. It cannot be undone. Export
            first if you want a copy.
          </p>
          <DangerButton
            label="Delete account"
            icon={<Trash size={ICON} weight="bold" aria-hidden="true" />}
            onClick={() => setDeleting(true)}
          />
        </div>
      </SettingsSection>
      <DeleteDialog opened={deleting} onClose={() => setDeleting(false)} />
    </div>
  );
}
