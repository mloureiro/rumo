import type { ReactNode } from 'react';

import type { ServerEntry } from '../servers/index.js';
import { useServersInHead } from './gate-head.js';
import { HardDrives, LockSimple, ShieldCheck } from './icons.js';
import { ServersButton } from './ServersButton.js';
import './gate.css';

const MARKS = { server: HardDrives, locked: LockSimple, protect: ShieldCheck } as const;

export function GateCard(props: {
  readonly server: ServerEntry | null;
  readonly mark?: keyof typeof MARKS;
  readonly online?: boolean;
  readonly wide?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const { server, mark = 'server', online = false, wide = false } = props;
  const serversInHead = useServersInHead();
  const Mark = MARKS[mark];
  return (
    <>
      {serversInHead ? null : (
        <div className="rumo-gate-top">
          <ServersButton />
        </div>
      )}
      <div className="rumo-gate" data-wide={wide ? '' : undefined}>
        {server === null ? null : (
          <p className="rumo-gate-server">
            <Mark size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            <span className="rumo-gate-name">{server.name}</span>
            <span className="rumo-gate-address">{server.url.replace(/\/$/, '')}</span>
            {online ? <span className="rumo-gate-online">Online</span> : null}
          </p>
        )}
        {props.children}
      </div>
    </>
  );
}
