import { Switch } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { INLINE_ERROR_AND_TOAST } from '../../app/query-client.js';
import { currentBridge } from '../../bridge/index.js';
import { BellSlash, CheckCircle, Info } from '../../components/icons.js';
import { Notice, useNotificationPermission, type Permission } from '../../components/index.js';
import { NOTIFICATIONS_SETTING, settingAt, useSettings } from '../../pages/index.js';
import { notOffered } from '../../servers/index.js';
import { Unavailable } from './settings-parts.js';

export const NO_SETTINGS = notOffered('settings-document');
export const NOTIFICATIONS_LEAD =
  'A notification when a task needs you and this window is not in front.';
export const NOTIFICATIONS_SAVE_FAILED = 'The setting could not be saved.';

const ICON = 'var(--rumo-icon-md)';

const PERMISSION_TEXT: Readonly<Record<Permission, string | null>> = {
  granted: null,
  default: 'This browser has not allowed notifications yet. It asks when you turn them on.',
  denied: 'This browser blocks notifications for this site. Allow them in the browser settings.',
  unsupported:
    'This browser cannot show notifications. The setting still applies to your other devices.',
};

function PermissionLine(props: {
  readonly native: boolean;
  readonly permission: Permission;
}): ReactNode {
  const { native, permission } = props;
  if (native || permission === 'granted') {
    return (
      <p className="rumo-settings-inline-note" data-tone="ok">
        <CheckCircle size={ICON} weight="fill" aria-hidden="true" />
        {native ? 'The Rumo app shows them.' : 'This browser shows them.'}
      </p>
    );
  }
  const text = PERMISSION_TEXT[permission];
  if (text === null) return null;
  if (permission === 'denied') {
    return (
      <Notice tone="warn">
        {text} <span className="rumo-settings-aside">They stay on for your other devices.</span>
      </Notice>
    );
  }
  if (permission === 'unsupported') return <Unavailable icon={BellSlash}>{text}</Unavailable>;
  return (
    <p className="rumo-settings-inline-note">
      <Info size={ICON} weight="bold" aria-hidden="true" />
      {text}
    </p>
  );
}

export function NotificationsPanel(): ReactNode {
  const data = useSettings({ errorShown: INLINE_ERROR_AND_TOAST });
  const [permission, setPermission] = useNotificationPermission();
  const [error, setError] = useState<string | null>(null);
  const [requested, setRequested] = useState<boolean | null>(null);
  if (data === null) return null;
  if (!data.offered) return <Unavailable>{NO_SETTINGS}</Unavailable>;
  const enabled =
    data.settings !== undefined && settingAt(data.settings, NOTIFICATIONS_SETTING) === true;
  const native = currentBridge() !== null;

  const change = (next: boolean): void => {
    setError(null);
    setRequested(next);
    const ask =
      next && !native && permission === 'default' && typeof Notification !== 'undefined'
        ? Notification.requestPermission().then((answer) => setPermission(answer))
        : Promise.resolve();
    void ask
      .then(() => data.set(NOTIFICATIONS_SETTING, next))
      .catch((cause: unknown) =>
        setError(cause instanceof Error ? cause.message : NOTIFICATIONS_SAVE_FAILED),
      )
      .finally(() => setRequested(null));
  };

  return (
    <div className="rumo-settings-block">
      <p className="rumo-settings-note">{NOTIFICATIONS_LEAD}</p>
      <div className="rumo-settings-card">
        <Switch
          size="md"
          label="Notify me when a task needs me"
          checked={requested ?? enabled}
          disabled={data.settings === undefined}
          onChange={(event) => change(event.currentTarget.checked)}
        />
        <p className="rumo-settings-note">
          The setting follows you to your other devices. Each browser keeps its own permission.
        </p>
        <PermissionLine native={native} permission={permission} />
        {error === null ? null : <Notice tone="danger">{error}</Notice>}
      </div>
    </div>
  );
}
