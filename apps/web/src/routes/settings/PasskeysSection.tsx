import { Button, Text, TextInput } from '@mantine/core';
import { useId, useState, type FormEvent, type ReactNode } from 'react';

import {
  PASSKEY_BROWSER_FAILED,
  PASSKEY_CANCELLED,
  PasskeyBrowserFailed,
} from '../../auth/webauthn.js';
import {
  ConfirmDialog,
  LoadFailed,
  LoadingShape,
  Notice,
  SilentReason,
  failureSentence,
  useFailure,
  useSilentReason,
  type OwnReasons,
} from '../../components/index.js';
import { GATE_FIELD_ORDER } from '../../components/gate-parts.js';
import { Fingerprint, Plus, Trash } from '../../components/icons.js';
import { useServers } from '../../servers/index.js';
import { useNow } from '../../time/clock.js';
import { usageMeta } from './account-model.js';
import { usePasskeys, type PasskeysData } from './passkey-data.js';
import {
  FormModal,
  SettingsRow,
  SettingsRows,
  SettingsSection,
  Unavailable,
} from './settings-parts.js';

export const NO_PASSKEYS = 'No passkeys are registered.';
export const PASSKEYS_UNAVAILABLE = 'This browser cannot register a passkey.';
export const PASSKEY_NOT_IN_APP =
  'Adding a passkey is not available in this app. Open this server in a browser to add one.';
export const PASSKEYS_FAILED = 'The passkeys could not be loaded.';

const ICON = 'var(--rumo-icon-md)';
const WHEN_BROWSER_FAILED: OwnReasons = { unexpected: PASSKEY_BROWSER_FAILED };

function AddDialog(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly data: PasskeysData;
}): ReactNode {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const { failure, report, note, clear } = useFailure();
  const error = failure?.sentence ?? null;
  const silent = useSilentReason('Add passkey');
  const silentId = useId();
  const close = (): void => {
    clear();
    props.onClose();
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (silent !== null) return;
    setBusy(true);
    clear();
    props.data
      .add(name.trim())
      .then((result) => {
        if (result === 'cancelled') {
          note(PASSKEY_CANCELLED);
          return;
        }
        setName('');
        props.onClose();
      })
      .catch((cause: unknown) =>
        report(
          failureSentence(
            'The passkey could not be added.',
            cause,
            cause instanceof PasskeyBrowserFailed ? WHEN_BROWSER_FAILED : undefined,
          ),
        ),
      )
      .finally(() => setBusy(false));
  };
  return (
    <FormModal
      opened={props.opened}
      onClose={close}
      title="Add passkey"
      onSubmit={submit}
      fields={
        <>
          <TextInput
            label="Name"
            description="To tell your passkeys apart."
            inputWrapperOrder={GATE_FIELD_ORDER}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            data-autofocus
          />
          <Text size="sm" c="dimmed">
            Your browser asks for your fingerprint, face or security key next.
          </Text>
        </>
      }
      notes={
        <>
          {error === null ? null : <Notice tone="danger">{error}</Notice>}
          <SilentReason id={silentId} reason={silent} />
        </>
      }
      footer={
        <Button
          type="submit"
          loading={busy}
          disabled={name.trim() === '' || silent !== null}
          aria-describedby={silent === null ? undefined : silentId}
          leftSection={<Fingerprint size={ICON} weight="bold" aria-hidden="true" />}
        >
          Add passkey
        </Button>
      }
    />
  );
}

function RemoveDialog(props: {
  readonly target: { readonly id: string; readonly name: string } | null;
  readonly data: PasskeysData;
  readonly onClose: () => void;
}): ReactNode {
  const { target, data } = props;
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  const failed = failure !== null;
  const confirmLabel = failed ? 'Try again' : 'Remove passkey';
  const silent = useSilentReason(confirmLabel);
  const close = (): void => {
    clear();
    props.onClose();
  };
  const confirm = (): void => {
    if (target === null) return;
    setBusy(true);
    clear();
    data
      .remove(target.id)
      .then(close, (cause: unknown) =>
        report(failureSentence(`${target.name} could not be removed.`, cause)),
      )
      .finally(() => setBusy(false));
  };
  return (
    <ConfirmDialog
      opened={target !== null}
      title={`Remove ${target?.name ?? 'passkey'}?`}
      onClose={close}
      confirmLabel={confirmLabel}
      confirmIcon={<Trash size={ICON} weight="bold" aria-hidden="true" />}
      busy={busy}
      blocked={silent}
      error={failure?.sentence}
      onConfirm={confirm}
    >
      {target?.name} will no longer sign you in.
    </ConfirmDialog>
  );
}

export function PasskeysSection(): ReactNode {
  const data = usePasskeys();
  const now = useNow();
  const inApp = useServers().transportContext.bridge !== null;
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  if (data === null) return null;
  return (
    <SettingsSection
      id="rumo-account-passkeys"
      icon={Fingerprint}
      title="Passkeys"
      help="A passkey signs you in to this server without a password."
      action={
        inApp ? undefined : (
          <Button
            variant="default"
            className="rumo-button-accent"
            size="xs"
            disabled={!data.available}
            leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
            onClick={() => setAdding(true)}
          >
            Add passkey
          </Button>
        )
      }
    >
      {inApp ? (
        <div className="rumo-settings-import-line">
          <Unavailable>{PASSKEY_NOT_IN_APP}</Unavailable>
        </div>
      ) : null}
      {inApp || data.available ? null : (
        <Unavailable icon={Fingerprint}>{PASSKEYS_UNAVAILABLE}</Unavailable>
      )}
      {data.failed ? <LoadFailed onRetry={data.reload}>{PASSKEYS_FAILED}</LoadFailed> : null}
      {!data.loaded && !data.failed ? <LoadingShape shape="card" /> : null}
      {data.loaded && data.passkeys.length === 0 ? (
        <p className="rumo-settings-note">{NO_PASSKEYS}</p>
      ) : null}
      {data.passkeys.length === 0 ? null : (
        <SettingsRows label="Registered passkeys">
          {data.passkeys.map((passkey) => (
            <SettingsRow
              key={passkey.id}
              label={passkey.name}
              title={passkey.name}
              meta={usageMeta(passkey.createdAt, passkey.lastUsedAt, now)}
              end={
                <Button
                  variant="subtle"
                  color="var(--rumo-danger)"
                  size="xs"
                  aria-label={`Remove passkey ${passkey.name}`}
                  onClick={() => setRemoving({ id: passkey.id, name: passkey.name })}
                >
                  Remove passkey
                </Button>
              }
            />
          ))}
        </SettingsRows>
      )}
      <AddDialog opened={adding} onClose={() => setAdding(false)} data={data} />
      <RemoveDialog target={removing} data={data} onClose={() => setRemoving(null)} />
    </SettingsSection>
  );
}
