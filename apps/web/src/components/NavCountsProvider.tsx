import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { useEpicFilter } from '../epics/epic-filter.js';
import { useProjectFilter } from '../projects/project-filter.js';
import { EPICS_FEATURE, PROPOSAL_SEEN_FEATURE, useTaskListOwner } from '../tasks/task-list.js';
import { ServerScope, useServers } from '../servers/index.js';
import { useShownSince } from '../time/use-shown-since.js';
import {
  BoardReadContext,
  NavCountsContext,
  NO_COUNTS,
  countNav,
  type BoardRead,
  type NavCounts,
} from './nav-counts.js';

type ServerRead = Pick<BoardRead, 'readAt' | 'failed'>;

type Report<Value> = (serverId: string, value: Value | null) => void;

function useReported<Value extends object>(): readonly [
  Readonly<Record<string, Value>>,
  Report<Value>,
] {
  const [reported, setReported] = useState<Readonly<Record<string, Value>>>({});
  const report = useCallback<Report<Value>>((serverId, value) => {
    setReported((current) => {
      if (value === null) {
        if (!(serverId in current)) return current;
        return Object.fromEntries(Object.entries(current).filter(([id]) => id !== serverId));
      }
      const known = current[serverId];
      const same =
        known !== undefined &&
        Object.entries(value).every(([name, field]) => known[name as keyof Value] === field);
      return same ? current : { ...current, [serverId]: value };
    });
  }, []);
  return [reported, report];
}

function Counter(props: {
  readonly serverId: string;
  readonly report: Report<NavCounts>;
  readonly reportRead: Report<ServerRead>;
}): null {
  const { serverId, report, reportRead } = props;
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
  const readAt = tasks.dataUpdatedAt;
  const failed = tasks.isError && tasks.data !== undefined;
  useEffect(() => {
    reportRead(serverId, { readAt, failed });
  }, [serverId, reportRead, readAt, failed]);
  useEffect(() => () => reportRead(serverId, null), [serverId, reportRead]);
  return null;
}

export function NavCountsProvider(props: { readonly children: ReactNode }): ReactNode {
  const { viewed } = useServers();
  const [reported, report] = useReported<NavCounts>();
  const [reads, reportRead] = useReported<ServerRead>();
  const shownAt = useShownSince();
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
  const oldest = useMemo<BoardRead>(() => {
    const known = viewed
      .flatMap((server) => reads[server.id] ?? [])
      .filter((one) => one.readAt > 0);
    return {
      readAt: known.length === 0 ? 0 : Math.min(...known.map((one) => one.readAt)),
      failed: known.some((one) => one.failed),
      shownAt,
    };
  }, [viewed, reads, shownAt]);
  return (
    <NavCountsContext.Provider value={total}>
      <BoardReadContext.Provider value={oldest}>
        {viewed.map((server) => (
          <ServerScope key={server.id} server={server}>
            <Counter serverId={server.id} report={report} reportRead={reportRead} />
          </ServerScope>
        ))}
        {props.children}
      </BoardReadContext.Provider>
    </NavCountsContext.Provider>
  );
}
