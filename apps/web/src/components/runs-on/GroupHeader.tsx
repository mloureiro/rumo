import type { ReactNode } from 'react';

import { agoText } from '../../time/format.js';
import { Desktop, WifiSlash } from '../icons.js';

const ICON = 'var(--rumo-icon-md)';

const lastSeen = (lastSeenAt: number | null, now: number): string =>
  lastSeenAt === null ? 'never' : agoText(lastSeenAt, now);

export function GroupHeader(props: {
  readonly machine: string;
  readonly online: boolean | null;
  readonly lastSeenAt: number | null;
  readonly stopped: boolean;
  readonly now: number;
}): ReactNode {
  const { machine, online, lastSeenAt, now } = props;
  return (
    <span className="rumo-runs-on-group">
      <Desktop size={ICON} weight="bold" aria-hidden="true" />
      <span>{machine}</span>
      {online === true ? (
        <span className="rumo-runs-on-group-state" data-state="online">
          <span className="rumo-runs-on-dot" aria-hidden="true" />
          online
        </span>
      ) : null}
      {online === false ? (
        <span className="rumo-runs-on-group-state" data-state="offline">
          <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
          {props.stopped ? 'stopped' : `offline, last seen ${lastSeen(lastSeenAt, now)}`}
        </span>
      ) : null}
    </span>
  );
}
