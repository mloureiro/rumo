import type { ReactNode } from 'react';
import { useLocation } from 'react-router';

import { isNotAnswering, useServers, type ServerEntry } from '../servers/index.js';
import {
  UPDATING_TEXT,
  UpdateNotice,
  useHeldUpdate,
  useNewPage,
  useUpdating,
} from '../updates/index.js';
import { useNow } from '../time/clock.js';
import { agoText } from '../time/format.js';
import { Notice } from './Notice.js';
import './connection-banners.css';
import { SERVERS_PATH } from './nav-items.js';

export function LastAnswer({ at }: { readonly at: number }): ReactNode {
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
  if (useUpdating(server.id)) {
    return (
      <Notice tone="info">
        <span className="rumo-connection-text">{UPDATING_TEXT}</span>
      </Notice>
    );
  }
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
  const { active, servers, connectionOf } = useServers();
  const held = useHeldUpdate(active?.id ?? '');
  const newPage = useNewPage(held.data?.installedWeb);
  const { pathname } = useLocation();
  if (pathname.replace(/\/$/, '') === SERVERS_PATH) return null;
  const down = servers.filter((server) => isNotAnswering(connectionOf(server.id)));
  return (
    <>
      {down.length === 0 ? null : (
        <div className="rumo-connection-banners">
          {down.map((server) => (
            <DownBanner key={server.id} server={server} />
          ))}
        </div>
      )}
      <UpdateNotice hidden={down.length > 0} newPage={newPage} />
    </>
  );
}
