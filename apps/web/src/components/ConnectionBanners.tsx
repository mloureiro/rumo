import type { ReactNode } from 'react';

import { useServers, type ServerEntry } from '../servers/index.js';
import { useNow } from '../time/clock.js';
import { agoText } from '../time/format.js';
import { Notice } from './Notice.js';
import './connection-banners.css';

const DOWN_STATES = new Set(['unreachable', 'timeout', 'server-error']);

function LastAnswer({ at }: { readonly at: number }): ReactNode {
  const now = useNow();
  const date = new Date(at);
  return (
    <time
      className="rumo-connection-last"
      aria-live="off"
      dateTime={date.toISOString()}
      title={date.toLocaleString()}
    >
      Last answer {agoText(at, now)}
    </time>
  );
}

function DownBanner({ server }: { readonly server: ServerEntry }): ReactNode {
  const { lastAnswerAt } = useServers();
  const at = lastAnswerAt(server.id);
  return (
    <Notice tone="warn">
      <span className="rumo-connection-text">
        {`${server.name} is not answering. Rumo retries on its own.`}
      </span>{' '}
      {at === null ? null : <LastAnswer at={at} />}
    </Notice>
  );
}

export function ConnectionBanners(): ReactNode {
  const { servers, connectionOf } = useServers();
  const down = servers.filter((server) => DOWN_STATES.has(connectionOf(server.id).state));
  if (down.length === 0) return null;
  return (
    <div className="rumo-connection-banners">
      {down.map((server) => (
        <DownBanner key={server.id} server={server} />
      ))}
    </div>
  );
}
