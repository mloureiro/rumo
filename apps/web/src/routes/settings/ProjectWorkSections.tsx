import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { CalendarDots, Flag, FolderSimple } from '../../components/icons.js';
import { IconGlyph } from '../../components/IconGlyph.js';
import { countNav } from '../../components/nav-counts.js';
import { useEpicFilter, useEpics, type EpicEntry } from '../../epics/index.js';
import { useProjectFilter } from '../../projects/index.js';
import { epicColumn } from '../../scope/scope-model.js';
import { useServers } from '../../servers/index.js';
import { useTaskList } from '../../tasks/task-list.js';
import { repeatText, useSchedules } from '../automation/index.js';
import { LIST_KEYS, STATUS_PARAM, formatFilter, type ListKey } from '../list/list-filter.js';
import { addedOn } from './machine-model.js';
import { SettingsSection } from './settings-parts.js';

const ICON = 'var(--rumo-icon-md)';

const OPEN_STATUSES = LIST_KEYS.filter((key) => key !== 'closed');

const listOf = (status: readonly ListKey[]): string =>
  `/list?${STATUS_PARAM}=${formatFilter(status) ?? ''}`;

const openTasks = (count: number): string => `${count} open ${count === 1 ? 'task' : 'tasks'}`;
const needMe = (count: number): string => `${count} ${count === 1 ? 'needs' : 'need'} me`;

const openCounts = (open: number, needs: number): readonly string[] => [
  ...(open === 0 ? [] : [openTasks(open)]),
  ...(needs === 0 ? [] : [needMe(needs)]),
];

function useShowProject(projectId: string): () => void {
  const { active, servers, selection, select } = useServers();
  const { choose } = useProjectFilter();
  const epic = useEpicFilter();
  return () => {
    if (servers.length > 1 && selection === null && active !== null) select(active.id);
    epic.choose(null);
    choose(projectId);
  };
}

export function ProjectCounts(props: {
  readonly projectId: string;
  readonly archived: boolean;
}): ReactNode {
  const { tasks } = useTaskList();
  const show = useShowProject(props.projectId);
  if (tasks.data === undefined) return null;
  const open = tasks.data.filter((card) => card.task.projectId === props.projectId).length;
  const needs = countNav(tasks.data, props.projectId, false, null).needsMe;
  const counts = [
    ...(open === 0 ? [] : [{ text: openTasks(open), to: listOf(OPEN_STATUSES) }]),
    ...(needs === 0 ? [] : [{ text: needMe(needs), to: listOf(['needs-me']) }]),
  ];
  if (counts.length === 0) return null;
  return (
    <p className="rumo-project-counts">
      {counts.map((count) =>
        props.archived ? (
          <span key={count.text}>{count.text}</span>
        ) : (
          <Link key={count.text} to={count.to} onClick={show}>
            {count.text}
          </Link>
        ),
      )}
    </p>
  );
}

function EpicItem(props: {
  readonly epic: EpicEntry;
  readonly meta: readonly string[];
}): ReactNode {
  const folder = <Flag size={ICON} weight="bold" aria-hidden="true" />;
  return (
    <li className="rumo-settings-row-item">
      {props.epic.icon === null ? folder : <IconGlyph value={props.epic.icon} fallback={folder} />}
      <div className="rumo-settings-row-body">
        <span className="rumo-settings-row-title">{props.epic.label}</span>
        {props.meta.length === 0 ? null : (
          <span className="rumo-settings-row-meta">
            {props.meta.map((part) => (
              <span key={part}>{part}</span>
            ))}
          </span>
        )}
      </div>
    </li>
  );
}

export function ProjectEpicsSection(props: { readonly projectId: string }): ReactNode {
  const data = useEpics();
  const { tasks } = useTaskList();
  const column = epicColumn({
    projectId: props.projectId,
    epics: data?.epics ?? [],
    cards: tasks.data,
    seenKnown: false,
    epicId: null,
  });
  const rows = [...column.open, ...column.closed].flatMap((row) =>
    row.epic === undefined ? [] : [{ ...row, epic: row.epic }],
  );
  if (rows.length === 0) return null;
  return (
    <SettingsSection id="rumo-project-epics" icon={Flag} title="Epics">
      <ul className="rumo-settings-rows" aria-label="Epics">
        {rows.map((row) => (
          <EpicItem
            key={row.epic.id}
            epic={row.epic}
            meta={
              row.epic.closedAt === null
                ? openCounts(tasks.data === undefined ? 0 : (row.open ?? 0), row.counts.needsMe)
                : [`Closed ${addedOn(row.epic.closedAt)}`]
            }
          />
        ))}
      </ul>
    </SettingsSection>
  );
}

export function ProjectSchedulesSection(props: {
  readonly projectId: string;
  readonly archived: boolean;
}): ReactNode {
  const data = useSchedules(props.projectId);
  const show = useShowProject(props.projectId);
  const schedules = data?.schedules ?? [];
  if (schedules.length === 0) return null;
  return (
    <SettingsSection
      id="rumo-project-schedules"
      icon={CalendarDots}
      title="Schedules"
      action={
        props.archived ? undefined : (
          <Link className="rumo-settings-link-end" to="/automation" onClick={show}>
            Open in Automation
          </Link>
        )
      }
    >
      <ul className="rumo-settings-rows" aria-label="Schedules">
        {schedules.map((view) => (
          <li key={view.wire.id} className="rumo-settings-row-item">
            <FolderSimple size={ICON} weight="bold" aria-hidden="true" />
            <div className="rumo-settings-row-body">
              <span className="rumo-settings-row-title">{view.title}</span>
              <span className="rumo-settings-row-meta">
                <span>{repeatText(view.wire)}</span>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}
