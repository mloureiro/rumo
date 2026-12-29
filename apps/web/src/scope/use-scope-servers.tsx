import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { ServerScope, isNotAnswering, useServers, type ConnectionView } from '../servers/index.js';
import type { BoardCard } from '../tasks/card-model.js';
import { PROPOSAL_SEEN_FEATURE, useTaskListOwnedIf } from '../tasks/task-list.js';
import type { ScopeServer, ServerLink } from './scope-model.js';

export const linkOf = (view: ConnectionView): ServerLink => {
  if (view.state === 'up') return 'online';
  return isNotAnswering(view) ? 'silent' : 'other';
};

interface Reported {
  readonly cards: readonly BoardCard[] | undefined;
  readonly seenKnown: boolean;
}

type Report = (serverId: string, reported: Reported) => void;

function ServerFeed(props: {
  readonly serverId: string;
  readonly owner: boolean;
  readonly report: Report;
}): null {
  const { serverId, owner, report } = props;
  const { tasks, features } = useTaskListOwnedIf(owner);
  const cards = tasks.data;
  const seenKnown = features.includes(PROPOSAL_SEEN_FEATURE);
  useEffect(() => {
    report(serverId, { cards, seenKnown });
  }, [serverId, report, cards, seenKnown]);
  return null;
}

export function useScopeServers(): {
  readonly servers: readonly ScopeServer[];
  readonly feeds: ReactNode;
} {
  const { servers, viewed, connectionOf } = useServers();
  const [reported, setReported] = useState<Readonly<Record<string, Reported>>>({});
  const report = useCallback<Report>((serverId, next) => {
    setReported((current) => ({ ...current, [serverId]: next }));
  }, []);
  return {
    servers: servers.map((server) => ({
      id: server.id,
      name: server.name,
      link: linkOf(connectionOf(server.id)),
      cards: reported[server.id]?.cards,
      seenKnown: reported[server.id]?.seenKnown ?? false,
    })),
    feeds: servers.map((server) => (
      <ServerScope key={server.id} server={server}>
        <ServerFeed
          serverId={server.id}
          owner={!viewed.some((entry) => entry.id === server.id)}
          report={report}
        />
      </ServerScope>
    )),
  };
}
