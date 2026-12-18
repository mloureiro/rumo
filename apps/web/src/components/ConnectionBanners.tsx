import { Text } from '@mantine/core';
import type { ReactNode } from 'react';

import { useServers } from '../servers/index.js';
import { Notice } from './Notice.js';

const DOWN_STATES = new Set(['unreachable', 'timeout', 'server-error']);

export function ConnectionBanners(): ReactNode {
  const { servers, connectionOf } = useServers();
  const down = servers.filter((server) => DOWN_STATES.has(connectionOf(server.id).state));
  if (down.length === 0) return null;
  return (
    <div className="rumo-connection-banners">
      {down.map((server) => (
        <Notice key={server.id} tone="warn">
          {servers.length > 1 ? (
            <Text span inherit fw={600}>
              {server.name}{' '}
            </Text>
          ) : null}
          Not answering, retrying
        </Notice>
      ))}
    </div>
  );
}
