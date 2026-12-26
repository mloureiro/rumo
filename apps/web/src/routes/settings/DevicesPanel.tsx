import { revokeClientDeviceRoute, type UiDevice } from '@rumo/contract';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import { INLINE_ERROR } from '../../app/query-client.js';
import { callRoute } from '../../auth/api.js';
import { ArrowsClockwise, Prohibit } from '../../components/icons.js';
import {
  ConfirmDialog,
  LoadFailed,
  loadFailed,
  Notice,
  failureSentence,
  useFailure,
} from '../../components/index.js';
import { LookBadge } from '../../components/LookBadge.js';
import { useServers } from '../../servers/index.js';
import { loadSigningKey, removeSigningKey } from '../../signing/index.js';
import { useNow } from '../../time/clock.js';
import { DEVICE_KIND_LOOKS, THIS_DEVICE_LOOK, usageMeta } from './account-model.js';
import { useDevices } from './device-data.js';
import { PasskeysSection } from './PasskeysSection.js';
import { RowAction, SettingsRow, SettingsRows, Unavailable } from './settings-parts.js';

export const NO_DEVICES = 'This server does not manage devices.';
export const DEVICES_FAILED = 'The devices could not be loaded.';
export const DEVICES_LEAD =
  'The signing keys this server accepts for your account. A revoked device has to pair or sign in again.';

const ICON = 'var(--rumo-icon-md)';

export function DevicesPanel(): ReactNode {
  const { clientOf, recheck } = useServers();
  const now = useNow();
  const [revoking, setRevoking] = useState<UiDevice | null>(null);
  const { serverId, offered, query: devices } = useDevices();

  const own = useQuery({
    queryKey: ['own-signing-key', serverId],
    queryFn: async () => (await loadSigningKey(serverId as string))?.deviceId ?? null,
    enabled: serverId !== null && offered,
  });

  const { failure, report, clear } = useFailure();
  const revoke = useMutation({
    mutationFn: async (device: UiDevice) => {
      const client = clientOf(serverId as string);
      if (client === null) return;
      const mine = await loadSigningKey(serverId as string);
      await callRoute(client, revokeClientDeviceRoute, { keyId: device.keyId });
      if (mine?.deviceId === device.keyId) {
        await removeSigningKey(serverId as string);
        recheck(serverId as string);
      }
    },
    onSuccess: () => setRevoking(null),
    meta: INLINE_ERROR,
  });

  if (!offered) {
    return (
      <div className="rumo-settings-block">
        <Unavailable>{NO_DEVICES}</Unavailable>
        <PasskeysSection />
      </div>
    );
  }

  const list = devices.data?.devices;
  const self = revoking !== null && revoking.keyId === own.data;
  const closeDialog = (): void => {
    clear();
    setRevoking(null);
  };
  const failed = failure !== null;
  const listFailed = loadFailed(devices);
  return (
    <div className="rumo-settings-block">
      <div className="rumo-settings-sheet">
        <div className="rumo-settings-sheet-body">
          <p className="rumo-settings-note">{DEVICES_LEAD}</p>
          {listFailed ? (
            <LoadFailed onRetry={() => devices.refetch()}>{DEVICES_FAILED}</LoadFailed>
          ) : null}
          {list === undefined && !listFailed ? (
            <div className="rumo-settings-skeleton" aria-hidden="true" />
          ) : null}
        </div>
        {list === undefined || list.length === 0 ? null : (
          <SettingsRows label="Devices">
            {list.map((device) => {
              const look = DEVICE_KIND_LOOKS[device.kind];
              return (
                <SettingsRow
                  key={device.keyId}
                  label={device.label}
                  lead={look.icon}
                  title={device.label}
                  badges={
                    <>
                      <LookBadge look={look} />
                      {device.keyId === own.data ? <LookBadge look={THIS_DEVICE_LOOK} /> : null}
                    </>
                  }
                  meta={usageMeta(device.createdAt, device.lastUsedAt, now)}
                  end={
                    <RowAction
                      name={device.label}
                      label="Revoke"
                      icon={<Prohibit size={ICON} weight="bold" aria-hidden="true" />}
                      onClick={() => setRevoking(device)}
                    />
                  }
                />
              );
            })}
          </SettingsRows>
        )}
      </div>
      <PasskeysSection />
      <ConfirmDialog
        opened={revoking !== null}
        title={self ? 'Revoke this device?' : `Revoke ${revoking?.label ?? 'device'}?`}
        onClose={closeDialog}
        confirmLabel={failed ? 'Try again' : 'Revoke device'}
        confirmIcon={
          failed ? (
            <ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />
          ) : (
            <Prohibit size={ICON} weight="bold" aria-hidden="true" />
          )
        }
        busy={revoke.isPending}
        note={
          self ? (
            <Notice tone="warn">
              This is the device you are using. Revoking it signs you out of this server here.
            </Notice>
          ) : undefined
        }
        error={failure?.sentence}
        onConfirm={() => {
          if (revoking === null) return;
          clear();
          revoke
            .mutateAsync(revoking)
            .catch((cause: unknown) =>
              report(failureSentence('The device could not be revoked.', cause)),
            );
        }}
      >
        {revoking?.label} will be refused until it is paired or signed in again.
      </ConfirmDialog>
    </div>
  );
}
