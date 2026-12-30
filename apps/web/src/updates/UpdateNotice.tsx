import { Anchor } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';

import { DismissButton } from '../components/DismissButton.js';
import { Notice } from '../components/Notice.js';
import { focusPageStart } from '../components/page-start.js';
import { settingAt, useSettings } from '../pages/index.js';
import { useNow } from '../time/clock.js';
import { failedResult, waitedADay } from './update-model.js';
import { useUpdate } from './update-query.js';

export const UPDATES_PATH = '/settings/updates';
export const CLOSED_FAILURE_SETTING = 'updates.closedFailure';
export const CLOSED_WAIT_SETTING = 'updates.closedWait';

interface Told {
  readonly setting: string;
  readonly mark: string;
  readonly text: string;
}

export function UpdateNotice({ hidden }: { readonly hidden: boolean }): ReactNode {
  const { availability, query } = useUpdate({ page: false });
  const settings = useSettings({ inlineError: true });
  const now = useNow();
  const { pathname } = useLocation();
  const [closedHere, setClosedHere] = useState<readonly string[]>([]);
  const state = query.data;
  if (hidden || availability !== 'offered' || state === undefined || settings === null) return null;
  if (pathname.replace(/\/$/, '') === UPDATES_PATH) return null;
  if (settings.offered && settings.settings === undefined && !settings.failed) return null;

  const closed = (notice: Told): boolean =>
    closedHere.includes(notice.mark) ||
    (settings.settings !== undefined &&
      settingAt(settings.settings, notice.setting) === notice.mark);

  const failed = failedResult(state);
  const waiting = waitedADay(state, now);
  const told: Told[] = [
    ...(failed === null
      ? []
      : [
          {
            setting: CLOSED_FAILURE_SETTING,
            mark: failed.endedAt,
            text: `${failed.back ? `Going back to ${failed.to}` : `The update to ${failed.to}`} did not work. The previous version is running.`,
          },
        ]),
    ...(waiting === null
      ? []
      : [
          {
            setting: CLOSED_WAIT_SETTING,
            mark: waiting.queuedAt,
            text: `Version ${waiting.to} has been waiting for a day. Tasks have been running all the time.`,
          },
        ]),
  ];
  const notice = told.find((one) => !closed(one));
  if (notice === undefined) return null;
  const close = (): void => {
    // The button goes away with the notice, which would leave the focus on the page's body.
    focusPageStart();
    setClosedHere((marks) => [...marks, notice.mark]);
    // A close that cannot be saved still holds until the page is loaded again.
    if (settings.offered) void settings.set(notice.setting, notice.mark).catch(() => undefined);
  };
  return (
    <div className="rumo-connection-banners rumo-update-banner">
      <Notice tone="warn" action={<DismissButton onDismiss={close} />}>
        <span className="rumo-connection-text">{notice.text}</span>{' '}
        <Anchor component={Link} to={UPDATES_PATH} inherit>
          Open updates
        </Anchor>
      </Notice>
    </div>
  );
}
