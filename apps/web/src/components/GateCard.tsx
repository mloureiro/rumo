import { Button } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { ReactNode } from 'react';

import { useServers, type ServerEntry } from '../servers/index.js';
import { ServersDialog } from '../servers-dialog/index.js';
import { HardDrives } from './icons.js';
import './gate.css';

export function GateCard(props: {
  readonly server: ServerEntry | null;
  readonly children: ReactNode;
}): ReactNode {
  const { server } = props;
  const [serversOpened, dialog] = useDisclosure(false);
  const { servers } = useServers();
  return (
    <>
      <div className="rumo-gate">
        {servers.length === 0 ? null : (
          <div className="rumo-gate-head">
            {server === null ? null : (
              <p className="rumo-gate-server">
                <span className="rumo-gate-name">{server.name}</span>
                <span className="rumo-gate-address">{server.url.replace(/\/$/, '')}</span>
              </p>
            )}
            <Button
              variant="subtle"
              color="var(--rumo-text-muted)"
              size="compact-sm"
              className="rumo-gate-servers"
              leftSection={
                <HardDrives size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
              }
              onClick={dialog.open}
            >
              Servers…
            </Button>
          </div>
        )}
        {props.children}
      </div>
      <ServersDialog opened={serversOpened} onClose={dialog.close} />
    </>
  );
}
