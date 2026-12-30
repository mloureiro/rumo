import type { UiUpdateState } from '@rumo/contract';
import { Anchor } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';

import { DismissButton } from '../components/DismissButton.js';
import { Notice } from '../components/Notice.js';
import { focusPageStart } from '../components/page-start.js';
import { settingAt, useSettings } from '../pages/index.js';
import { useNow } from '../time/clock.js';
import { PageNotice } from './PageNotice.js';
import { cannotInstall, failedResult, isWeb, waitedADay } from './update-model.js';
import { useUpdate } from './update-query.js';

export const UPDATES_PATH = '/settings/updates';
export const CLOSED_FAILURE_SETTING = 'updates.closedFailure';
export const CLOSED_WAIT_SETTING = 'updates.closedWait';
// One per reason, so that closing one reason does not bring another back.
export const CLOSED_BLOCKED_SETTING = 'updates.closedBlocked';

interface Told {
  readonly setting: string;
  readonly mark: string;
  readonly text: string;
}

function toldAbout(state: UiUpdateState, now: number): readonly Told[] {
  const failed = failedResult(state);
  const waiting = waitedADay(state, now);
  const stuck = cannotInstall(state);
  const did = (): string => {
    if (failed === null) return '';
    if (isWeb(failed)) {
      return `${failed.back ? `Going back to browser client ${failed.to}` : `The browser client update to ${failed.to}`} did not work. You still have the previous version.`;
    }
    return `${failed.back ? `Going back to ${failed.to}` : `The update to ${failed.to}`} did not work. The previous version is running.`;
  };
  return [
    ...(failed === null
      ? []
      : [{ setting: CLOSED_FAILURE_SETTING, mark: failed.endedAt, text: did() }]),
    ...(waiting === null
      ? []
      : [
          {
            setting: CLOSED_WAIT_SETTING,
            mark: waiting.queuedAt,
            text: `Version ${waiting.to} has been waiting for a day. Tasks have been running all the time.`,
          },
        ]),
    ...(stuck === null
      ? []
      : [
          {
            setting: `${CLOSED_BLOCKED_SETTING}.${stuck.code}`,
            mark: state.installed,
            text: `Version ${stuck.version} is ready but cannot install by itself.`,
          },
        ]),
  ];
}

const closedKey = ({ setting, mark }: Told): string => `${setting}=${mark}`;

export function UpdateNotice(props: {
  readonly hidden: boolean;
  readonly newPage: string | null;
}): ReactNode {
  const { availability, query } = useUpdate({ page: false });
  const settings = useSettings({ inlineError: true });
  const now = useNow();
  const { pathname } = useLocation();
  const [closedHere, setClosedHere] = useState<readonly string[]>([]);
  const state = query.data;
  if (props.hidden) return null;
  const otherwise = props.newPage === null ? null : <PageNotice version={props.newPage} />;
  if (availability !== 'offered' || state === undefined || settings === null) return otherwise;
  if (pathname.replace(/\/$/, '') === UPDATES_PATH) return otherwise;
  if (settings.offered && settings.settings === undefined && !settings.failed) return otherwise;

  const closed = (notice: Told): boolean =>
    closedHere.includes(closedKey(notice)) ||
    (settings.settings !== undefined &&
      settingAt(settings.settings, notice.setting) === notice.mark);

  const notice = toldAbout(state, now).find((one) => !closed(one));
  if (notice === undefined) return otherwise;
  const close = (): void => {
    // The button goes away with the notice, which would leave the focus on the page's body.
    focusPageStart();
    setClosedHere((keys) => [...keys, closedKey(notice)]);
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
