import { Button, Switch } from '@mantine/core';
import { useRef, useState, type ReactNode } from 'react';

import { currentBridge } from '../../bridge/index.js';
import { Bell, BellSlash, CheckCircle, Info } from '../../components/icons.js';
import {
  Notice,
  failureSentence,
  useFailure,
  useNotificationPermission,
  type Permission,
} from '../../components/index.js';
import { NOTIFICATIONS_SETTING, settingAt, useSettings } from '../../pages/index.js';
import { notOffered } from '../../servers/index.js';
import { Unavailable } from './settings-parts.js';

export const NO_SETTINGS = notOffered('settings-document');
export const NOTIFICATIONS_LEAD =
  'A notification when a task needs you and this window is not in front.';
export const NOTIFICATIONS_SAVE_FAILED = 'The setting could not be saved.';
export const NOT_ASKED = 'This browser has not been asked yet.';
export const ASK_FAILED = 'This browser could not be asked.';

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
  readonly onAllow: (() => void) | null;
}): ReactNode {
  const { native, permission, onAllow } = props;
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
  if (onAllow !== null) {
    return (
      <div className="rumo-settings-allow">
        <p className="rumo-settings-inline-note">
          <Info size={ICON} weight="bold" aria-hidden="true" />
          {NOT_ASKED}
        </p>
        <Button
          variant="default"
          color="var(--rumo-accent-text)"
          leftSection={<Bell size={ICON} weight="bold" aria-hidden="true" />}
          onClick={onAllow}
        >
          Allow in this browser
        </Button>
      </div>
    );
  }
  return (
    <p className="rumo-settings-inline-note">
      <Info size={ICON} weight="bold" aria-hidden="true" />
      {text}
    </p>
  );
}

export function NotificationsPanel(): ReactNode {
  const data = useSettings({ inlineError: true });
  const [permission, setPermission] = useNotificationPermission();
  const { failure, report, clear } = useFailure();
  const error = failure?.sentence ?? null;
  const asking = useFailure();
  const [requested, setRequested] = useState<boolean | null>(null);
  const toggle = useRef<HTMLInputElement>(null);
  if (data === null) return null;
  if (!data.offered) return <Unavailable>{NO_SETTINGS}</Unavailable>;
  const enabled =
    data.settings !== undefined && settingAt(data.settings, NOTIFICATIONS_SETTING) === true;
  const native = currentBridge() !== null;

  const askBrowser = (): Promise<NotificationPermission> =>
    Notification.requestPermission().then((answer) => {
      setPermission(answer);
      return answer;
    });

  const allow = (): void => {
    asking.clear();
    void askBrowser()
      .then((answer) => {
        // The button that asked goes away with the answer and would take the focus with it.
        if (answer !== 'default') toggle.current?.focus();
      })
      .catch((cause: unknown) => asking.report(failureSentence(ASK_FAILED, cause)));
  };

  const change = (next: boolean): void => {
    clear();
    setRequested(next);
    const ask: Promise<unknown> =
      next && !native && permission === 'default' && typeof Notification !== 'undefined'
        ? askBrowser()
        : Promise.resolve();
    void ask
      .then(() => data.set(NOTIFICATIONS_SETTING, next))
      .catch((cause: unknown) => report(failureSentence(NOTIFICATIONS_SAVE_FAILED, cause)))
      .finally(() => setRequested(null));
  };

  return (
    <div className="rumo-settings-block">
      <p className="rumo-settings-note">{NOTIFICATIONS_LEAD}</p>
      <div className="rumo-settings-card">
        <Switch
          ref={toggle}
          size="md"
          label="Notify me when a task needs me"
          checked={requested ?? enabled}
          disabled={data.settings === undefined}
          onChange={(event) => change(event.currentTarget.checked)}
        />
        <p className="rumo-settings-note">
          The setting follows you to your other devices. Each browser keeps its own permission.
        </p>
        {error === null ? null : <Notice tone="danger">{error}</Notice>}
      </div>
      <div className="rumo-settings-card">
        <div role="status">
          <PermissionLine
            native={native}
            permission={permission}
            onAllow={enabled && requested === null ? allow : null}
          />
        </div>
        {asking.failure === null ? null : <Notice tone="danger">{asking.failure.sentence}</Notice>}
      </div>
    </div>
  );
}
