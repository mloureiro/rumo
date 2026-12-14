import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { useEpicFilter } from '../epics/epic-filter.js';
import { useProjectFilter } from '../projects/project-filter.js';
import {
  EPICS_FEATURE,
  PROPOSAL_SEEN_FEATURE,
  useTaskListOwner,
} from '../routes/board/board-data.js';
import { ServerScope, useServers } from '../servers/index.js';
import { NavCountsContext, NO_COUNTS, countNav, type NavCounts } from './nav-counts.js';

type Report = (serverId: string, counts: NavCounts | null) => void;

function Counter(props: { readonly serverId: string; readonly report: Report }): null {
  const { serverId, report } = props;
  const { tasks, features } = useTaskListOwner();
  const { projectId } = useProjectFilter();
  const { epicId } = useEpicFilter();
  const filter = features.includes('projects') ? projectId : null;
  const epicFilter = features.includes(EPICS_FEATURE) ? epicId : null;
  const seenKnown = features.includes(PROPOSAL_SEEN_FEATURE);
  const { needsMe, proposals } = useMemo(
    () => countNav(tasks.data, filter, seenKnown, epicFilter),
    [tasks.data, filter, seenKnown, epicFilter],
  );
  useEffect(() => {
    report(serverId, { needsMe, proposals });
  }, [serverId, report, needsMe, proposals]);
  useEffect(() => () => report(serverId, null), [serverId, report]);
  return null;
}

export function NavCountsProvider(props: { readonly children: ReactNode }): ReactNode {
  const { viewed } = useServers();
  const [reported, setReported] = useState<Readonly<Record<string, NavCounts>>>({});
  const report = useCallback<Report>((serverId, counts) => {
    setReported((current) => {
      if (counts === null) {
        if (!(serverId in current)) return current;
        return Object.fromEntries(Object.entries(current).filter(([id]) => id !== serverId));
      }
      const known = current[serverId];
      if (known?.needsMe === counts.needsMe && known.proposals === counts.proposals) return current;
      return { ...current, [serverId]: counts };
    });
  }, []);
  const total = useMemo(
    () =>
      viewed.reduce<NavCounts>((sum, server) => {
        const counts = reported[server.id] ?? NO_COUNTS;
        return {
          needsMe: sum.needsMe + counts.needsMe,
          proposals: sum.proposals + counts.proposals,
        };
      }, NO_COUNTS),
    [viewed, reported],
  );
  return (
    <NavCountsContext.Provider value={total}>
      {viewed.map((server) => (
        <ServerScope key={server.id} server={server}>
          <Counter serverId={server.id} report={report} />
        </ServerScope>
      ))}
      {props.children}
    </NavCountsContext.Provider>
  );
}
