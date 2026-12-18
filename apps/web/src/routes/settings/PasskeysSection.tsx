import { Button, Text, TextInput } from '@mantine/core';
import { useState, type FormEvent, type ReactNode } from 'react';

import { messageOf } from '../../auth/messages.js';
import { PasskeyCancelled } from '../../auth/webauthn.js';
import { ConfirmDialog } from '../../components/index.js';
import { Fingerprint, Plus, Trash } from '../../components/icons.js';
import { useNow } from '../../time/clock.js';
import { usageMeta } from './account-model.js';
import { usePasskeys, type PasskeysData } from './passkey-data.js';
import {
  FormModal,
  LoadFailed,
  RowAction,
  SettingsNotice,
  SettingsRow,
  SettingsRows,
  SettingsSection,
  Unavailable,
} from './settings-parts.js';

export const NO_PASSKEYS = 'No passkeys are registered.';
export const PASSKEYS_UNAVAILABLE = 'This browser cannot register a passkey.';
export const PASSKEYS_FAILED = 'The passkeys could not be loaded.';

const ICON = 'var(--rumo-icon-md)';

function AddDialog(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly data: PasskeysData;
}): ReactNode {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = (): void => {
    setError(null);
    props.onClose();
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    props.data
      .add(name.trim())
      .then(() => {
        setName('');
        props.onClose();
      })
      .catch((cause: unknown) =>
        setError(cause instanceof PasskeyCancelled ? cause.message : messageOf(cause)),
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
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            data-autofocus
          />
          {error === null ? null : <SettingsNotice tone="danger">{error}</SettingsNotice>}
          <Text size="sm" c="dimmed">
            Your browser asks for your fingerprint, face or security key next.
          </Text>
        </>
      }
      footer={
        <Button
          type="submit"
          loading={busy}
          disabled={name.trim() === ''}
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
  const [failed, setFailed] = useState(false);
  const close = (): void => {
    setFailed(false);
    props.onClose();
  };
  const confirm = (): void => {
    if (target === null) return;
    setBusy(true);
    setFailed(false);
    data
      .remove(target.id)
      .then(close, () => setFailed(true))
      .finally(() => setBusy(false));
  };
  return (
    <ConfirmDialog
      opened={target !== null}
      title={`Remove ${target?.name ?? 'passkey'}?`}
      onClose={close}
      confirmLabel={failed ? 'Try again' : 'Remove passkey'}
      confirmIcon={<Trash size={ICON} weight="bold" aria-hidden="true" />}
      busy={busy}
      error={
        failed
          ? `${target?.name ?? 'The passkey'} could not be removed. The server did not answer.`
          : undefined
      }
      onConfirm={confirm}
    >
      {target?.name} will no longer sign you in.
    </ConfirmDialog>
  );
}

export function PasskeysSection(): ReactNode {
  const data = usePasskeys();
  const now = useNow();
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
        <Button
          variant="default"
          color="var(--rumo-accent-text)"
          disabled={!data.available}
          leftSection={<Plus size={ICON} weight="bold" aria-hidden="true" />}
          onClick={() => setAdding(true)}
        >
          Add passkey
        </Button>
      }
    >
      {data.available ? null : <Unavailable icon={Fingerprint}>{PASSKEYS_UNAVAILABLE}</Unavailable>}
      {data.failed ? <LoadFailed onRetry={data.reload}>{PASSKEYS_FAILED}</LoadFailed> : null}
      {data.loaded && data.passkeys.length === 0 ? (
        <p className="rumo-settings-note">{NO_PASSKEYS}</p>
      ) : null}
      {data.passkeys.length === 0 ? null : (
        <SettingsRows label="Registered passkeys">
          {data.passkeys.map((passkey) => (
            <SettingsRow
              key={passkey.id}
              label={passkey.name}
              lead={Fingerprint}
              title={passkey.name}
              meta={usageMeta(passkey.createdAt, passkey.lastUsedAt, now)}
              end={
                <RowAction
                  name={passkey.name}
                  label="Remove"
                  icon={<Trash size={ICON} weight="bold" aria-hidden="true" />}
                  onClick={() => setRemoving({ id: passkey.id, name: passkey.name })}
                />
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
