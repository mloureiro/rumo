import type { ReactNode } from 'react';

import { featuresOf, isNotAnswering, useServers } from '../servers/index.js';
import { STOPPED_WORKERS_FEATURE, useMachinePresence } from './machines/machine-presence.js';
import { stoppedNoticeSentence } from './machines/worker-stop.js';
import { Notice } from './Notice.js';
import './connection-banners.css';

function StoppedWorkers(): ReactNode {
  const stopped = (useMachinePresence().machines ?? []).flatMap(({ machine, stopped: stop }) =>
    stop ? [{ name: machine.name, stop }] : [],
  );
  if (stopped.length === 0) return null;
  return (
    <div className="rumo-connection-banners">
      {stopped.map(({ name, stop }) => (
        <Notice key={name} tone="warn">
          <span className="rumo-connection-text">{stoppedNoticeSentence(name, stop)}</span>
        </Notice>
      ))}
    </div>
  );
}

export function StoppedWorkerNotice(): ReactNode {
  const { active, connectionOf } = useServers();
  if (active === null) return null;
  const connection = connectionOf(active.id);
  const shown =
    !isNotAnswering(connection) && featuresOf(connection).includes(STOPPED_WORKERS_FEATURE);
  return shown ? <StoppedWorkers /> : null;
}
