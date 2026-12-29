import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { IconGlyph } from '../components/IconGlyph.js';
import {
  Archive,
  CaretDown,
  FolderSimple,
  HardDrives,
  Plus,
  SquaresFour,
} from '../components/icons.js';
import { EpicGlyph } from '../epics/EpicGlyph.js';
import { NEW_EPIC_LABEL } from '../epics/new-epic-action.js';
import { useEpics } from '../epics/use-epics.js';
import { useProjectFilter } from '../projects/project-filter.js';
import { useProjects } from '../projects/use-projects.js';
import {
  ServerScope,
  isNotAnswering,
  useServers,
  type ConnectionView,
  type ServerEntry,
  NOT_ANSWERING_WORD,
  ONLINE_WORD,
} from '../servers/index.js';
import type { BoardCard } from '../tasks/card-model.js';
import { PROPOSAL_SEEN_FEATURE, useTaskList, useTaskListOwnedIf } from '../tasks/task-list.js';
import { useFocusWhen } from './focus-row.js';
import type { TaskScope } from './task-scope.js';
import {
  epicColumn,
  projectRows,
  serverRows,
  NO_PROJECT_NOTE,
  type EpicRow,
  type ServerLink,
} from './scope-model.js';
import { ScopeColumn, ScopeFailure, ScopeRow, ScopeSkeleton } from './ScopeRow.js';

export type ScopeLevel = 'server' | 'project' | 'epic';

export interface ColumnFocus {
  readonly initial: ScopeLevel;
  readonly pending: ScopeLevel | null;
  readonly opening: boolean;
  want(level: ScopeLevel): void;
  done(): void;
}

export const linkOf = (view: ConnectionView): ServerLink => {
  if (view.state === 'up') return 'online';
  return isNotAnswering(view) ? 'silent' : 'other';
};

const STATUS = {
  online: { text: ONLINE_WORD, tone: 'online' },
  silent: { text: NOT_ANSWERING_WORD, tone: 'silent' },
  other: null,
} as const;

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

export function ServerColumn(props: {
  readonly focus: ColumnFocus;
  readonly onPick: (serverId: string | null) => void;
}): ReactNode {
  const { focus, onPick } = props;
  const { servers, viewed, selection, connectionOf } = useServers();
  const [reported, setReported] = useState<Readonly<Record<string, Reported>>>({});
  const report = useCallback<Report>((serverId, next) => {
    setReported((current) => ({ ...current, [serverId]: next }));
  }, []);
  const box = useFocusWhen<HTMLElement>(focus.pending === 'server', true, focus);
  const rows = serverRows(
    servers.map((server) => ({
      id: server.id,
      name: server.name,
      link: linkOf(connectionOf(server.id)),
      cards: reported[server.id]?.cards,
      seenKnown: reported[server.id]?.seenKnown ?? false,
    })),
    selection,
  );
  return (
    <ScopeColumn title="Server" narrow ref={box}>
      {servers.map((server) => (
        <ServerScope key={server.id} server={server}>
          <ServerFeed
            serverId={server.id}
            owner={!viewed.some((entry) => entry.id === server.id)}
            report={report}
          />
        </ServerScope>
      ))}
      {rows.map((row) => (
        <ScopeRow
          key={row.id ?? 'all'}
          label={row.label}
          glyph={<HardDrives size="var(--rumo-icon-md)" weight="bold" />}
          current={row.current}
          whole={row.id === null}
          autoFocus={focus.initial === 'server'}
          status={row.link === null ? null : STATUS[row.link]}
          counts={row.counts}
          onClick={() => onPick(row.id)}
        />
      ))}
    </ScopeColumn>
  );
}

function ProjectGlyph(props: { readonly icon: string | null }): ReactNode {
  const folder = <FolderSimple size="var(--rumo-icon-md)" weight="bold" />;
  return props.icon === null ? (
    folder
  ) : (
    <IconGlyph value={props.icon} fallback={<FolderSimple size="1em" weight="bold" />} />
  );
}

interface ProjectGroupProps {
  readonly server: ServerEntry;
  readonly headed: boolean;
  readonly takesFocus: boolean;
  readonly inView: boolean;
  readonly task: TaskScope | null;
  readonly focus: ColumnFocus;
  readonly onPicked: () => void;
  readonly onCreate: () => void;
}

function ProjectGroup(props: ProjectGroupProps): ReactNode {
  const { server, headed, takesFocus, inView, task, focus, onPicked, onCreate } = props;
  const { servers, connectionOf, select } = useServers();
  const data = useProjects();
  const { tasks, features } = useTaskList();
  const { projectId, choose } = useProjectFilter();
  const [retried, setRetried] = useState(false);
  const [busy, setBusy] = useState(false);
  const projects = data?.projects;
  const failed = data !== null && projects === undefined && (data.failed || retried);
  const silent = linkOf(connectionOf(server.id)) === 'silent';
  const ready = data === null ? silent : projects !== undefined || (data.failed && !retried);
  const box = useFocusWhen<HTMLDivElement>(takesFocus && focus.pending === 'project', ready, focus);
  if (data === null && !silent) return null;
  const retry = (): void => {
    if (data === null) return;
    setRetried(true);
    setBusy(true);
    focus.want('project');
    void data.retry().finally(() => setBusy(false));
  };
  const pick = (id: string | null) => (): void => {
    choose(id);
    select(server.id);
    onPicked();
  };
  const rows =
    projects === undefined
      ? []
      : projectRows({
          projects,
          cards: tasks.data,
          seenKnown: features.includes(PROPOSAL_SEEN_FEATURE),
          projectId: task === null ? projectId : task.projectId,
        });
  return (
    <div ref={box} role="group" aria-label={server.name}>
      {headed ? <p className="rumo-scope-subtitle">{server.name}</p> : null}
      {data === null ? (
        <p className="rumo-scope-note">{`${server.name} is not answering. Rumo retries on its own.`}</p>
      ) : failed ? (
        <ScopeFailure busy={busy} onRetry={retry}>
          The projects could not be loaded.
        </ScopeFailure>
      ) : projects === undefined ? (
        <ScopeSkeleton />
      ) : (
        <>
          {rows.map((row) => (
            <ScopeRow
              key={row.id ?? 'all'}
              label={row.label}
              glyph={
                row.id === null ? (
                  <SquaresFour size="var(--rumo-icon-md)" weight="bold" />
                ) : (
                  <ProjectGlyph icon={row.icon} />
                )
              }
              current={inView && row.current}
              whole={row.id === null}
              autoFocus={takesFocus && focus.initial === 'project'}
              open={row.open}
              counts={row.counts}
              onClick={pick(row.id)}
            />
          ))}
          <ScopeRow
            tone="action"
            label="New project…"
            {...(servers.length > 1 ? { accessibleName: `New project in ${server.name}` } : {})}
            glyph={<Plus size="var(--rumo-icon-md)" weight="bold" />}
            onClick={onCreate}
          />
        </>
      )}
    </div>
  );
}

export function ProjectColumn(props: {
  readonly focus: ColumnFocus;
  readonly task: TaskScope | null;
  readonly onPicked: (serverId: string) => void;
  readonly onCreate: (serverId: string) => void;
}): ReactNode {
  const { focus, task, onPicked, onCreate } = props;
  const { servers, active, viewed } = useServers();
  return (
    <ScopeColumn title="Project">
      {servers.map((server) => (
        <ServerScope key={server.id} server={server}>
          <ProjectGroup
            server={server}
            headed={servers.length > 1}
            takesFocus={server.id === active?.id}
            inView={
              task === null
                ? viewed.some((entry) => entry.id === server.id)
                : server.id === active?.id
            }
            task={task}
            focus={focus}
            onPicked={() => onPicked(server.id)}
            onCreate={() => onCreate(server.id)}
          />
        </ServerScope>
      ))}
    </ScopeColumn>
  );
}

export function EpicNoteColumn(): ReactNode {
  return (
    <ScopeColumn title="Epic">
      <p className="rumo-scope-note">{NO_PROJECT_NOTE}</p>
    </ScopeColumn>
  );
}

export function EpicColumn(props: {
  readonly focus: ColumnFocus;
  readonly projectId: string | null;
  readonly epicId: string | null;
  readonly onPick: (epicId: string | null) => void;
  readonly onCreate: () => void;
}): ReactNode {
  const { focus, projectId, epicId, onPick, onCreate } = props;
  const data = useEpics();
  const projects = useProjects();
  const { tasks, features } = useTaskList();
  const [retried, setRetried] = useState(false);
  const [shown, setShown] = useState<boolean | null>(null);
  const epics = data?.epics;
  const failed = data !== null && epics === undefined && (data.failed || retried);
  const ready = projectId === null || epics !== undefined || (data?.failed === true && !retried);
  const box = useFocusWhen<HTMLElement>(focus.pending === 'epic', ready, focus);
  if (data === null) return null;
  const project = projects?.projects?.find((entry) => entry.id === projectId);
  const column = epicColumn({
    projectId,
    epics: epics ?? [],
    cards: tasks.data,
    seenKnown: features.includes(PROPOSAL_SEEN_FEATURE),
    epicId,
  });
  const expanded = shown ?? column.closed.some((row) => row.current);
  const row = (entry: EpicRow): ReactNode => (
    <ScopeRow
      key={entry.id ?? 'all'}
      label={entry.label}
      glyph={<EpicGlyph epic={entry.epic} />}
      current={entry.current}
      whole={entry.id === null}
      autoFocus={focus.initial === 'epic'}
      open={entry.open}
      counts={entry.counts}
      onClick={() => onPick(entry.id)}
    />
  );
  const list = (): ReactNode => {
    if (column.note !== null) return <p className="rumo-scope-note">{column.note}</p>;
    if (failed) {
      return (
        <ScopeFailure
          busy={data.fetching}
          onRetry={() => {
            setRetried(true);
            focus.want('epic');
            data.retry();
          }}
        >
          The epics could not be loaded.
        </ScopeFailure>
      );
    }
    if (epics === undefined) return <ScopeSkeleton />;
    return (
      <>
        {column.open.map(row)}
        {column.closed.length === 0 ? null : (
          <>
            <ScopeRow
              label={`Closed · ${column.closed.length}`}
              glyph={<Archive size="var(--rumo-icon-md)" weight="bold" />}
              expanded={expanded}
              trailing={
                <CaretDown
                  className="rumo-scope-disclosure"
                  data-open={expanded ? 'true' : undefined}
                  size="var(--rumo-icon-sm)"
                  weight="bold"
                />
              }
              onClick={() => setShown(!expanded)}
            />
            {expanded ? column.closed.map(row) : null}
          </>
        )}
        {data.canCreate ? (
          <ScopeRow
            tone="action"
            label={NEW_EPIC_LABEL}
            glyph={<Plus size="var(--rumo-icon-md)" weight="bold" />}
            onClick={onCreate}
          />
        ) : null}
        <p className="rumo-scope-note">Epics filter the board and the list.</p>
      </>
    );
  };
  return (
    <ScopeColumn
      title={projectId === null || project === undefined ? 'Epic' : `Epic · ${project.label}`}
      ref={box}
    >
      {list()}
    </ScopeColumn>
  );
}
