import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';

import { CalendarDots, CaretRight } from '../../components/icons.js';
import { LoadFailed, StatusBadge } from '../../components/index.js';
import { EntityGlyph } from '../../components/IconGlyph.js';
import { countNav } from '../../components/nav-counts.js';
import { EpicGlyph, useEpicFilter, useEpics, type EpicEntry } from '../../epics/index.js';
import { useProjectFilter } from '../../projects/index.js';
import { epicColumn } from '../../scope/scope-model.js';
import { waitsTagOf } from '../board/badges.js';
import { useServers } from '../../servers/index.js';
import { useClosedCount } from '../../tasks/closed-cards.js';
import { useTaskList } from '../../tasks/task-list.js';
import { repeatText, useSchedules } from '../automation/index.js';
import { LIST_KEYS, STATUS_PARAM, formatFilter, type ListKey } from '../list/list-filter.js';
import { SettingsSection } from './settings-parts.js';
import { addedOn } from '../../time/format.js';

const ICON = 'var(--rumo-icon-md)';
const EPICS_FAILED = 'The epics could not be loaded.';
const SCHEDULES_FAILED = 'The schedules could not be loaded.';

const OPEN_STATUSES = LIST_KEYS.filter((key) => key !== 'closed');

const listOf = (status: readonly ListKey[]): string =>
  `/list?${STATUS_PARAM}=${formatFilter(status) ?? ''}`;

const openTasks = (count: number): string => `${count} open ${count === 1 ? 'task' : 'tasks'}`;
const needMe = (count: number): string => `${count} ${count === 1 ? 'needs' : 'need'} me`;

interface Count {
  readonly text: string;
  readonly tone?: 'needs-me' | 'blocked';
}

const openCounts = (open: number, needs: number, blocked: number): readonly Count[] => [
  ...(open === 0 ? [] : [{ text: `${open} open` }]),
  ...(needs === 0 ? [] : [{ text: needMe(needs), tone: 'needs-me' as const }]),
  ...(blocked === 0 ? [] : [{ text: `${blocked} blocked`, tone: 'blocked' as const }]),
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
  const closed = useClosedCount(props.projectId);
  const show = useShowProject(props.projectId);
  if (tasks.data === undefined) return null;
  const open = tasks.data.filter((card) => card.task.projectId === props.projectId).length;
  const needs = countNav(tasks.data, props.projectId, false, null).needsMe;
  const counts = [
    ...(open === 0 ? [] : [{ text: openTasks(open), to: listOf(OPEN_STATUSES) }]),
    ...(needs === 0 ? [] : [{ text: needMe(needs), to: listOf(['needs-me']), tone: 'needs-me' }]),
    ...(closed === undefined || closed === 0
      ? []
      : [{ text: `${closed} closed`, to: listOf(['closed']) }]),
  ];
  if (counts.length === 0) return null;
  return (
    <p className="rumo-project-counts">
      {counts.map((count) =>
        props.archived ? (
          <span key={count.text} data-tone={'tone' in count ? count.tone : undefined}>
            {count.text}
          </span>
        ) : (
          <Link
            key={count.text}
            to={count.to}
            onClick={show}
            data-tone={'tone' in count ? count.tone : undefined}
          >
            {count.text}
          </Link>
        ),
      )}
    </p>
  );
}

function EpicItem(props: { readonly epic: EpicEntry; readonly meta: readonly Count[] }): ReactNode {
  return (
    <li className="rumo-settings-row-item">
      <EpicGlyph epic={props.epic} />
      <span className="rumo-settings-row-title">{props.epic.label}</span>
      {props.meta.length === 0 ? null : (
        <span className="rumo-epic-counts">
          {props.meta.map((part) => (
            <span
              key={part.text}
              className={part.tone === undefined ? undefined : 'rumo-settings-tag'}
              data-tone={part.tone}
            >
              {part.text}
            </span>
          ))}
        </span>
      )}
    </li>
  );
}

export function ProjectEpicsSection(props: { readonly projectId: string }): ReactNode {
  const data = useEpics();
  const { tasks } = useTaskList();
  const blocked = useMemo(() => {
    const counted = new Map<string, number>();
    for (const card of tasks.data ?? []) {
      const id = card.task.epicId;
      if (!id || waitsTagOf(card) === null) continue;
      counted.set(id, (counted.get(id) ?? 0) + 1);
    }
    return counted;
  }, [tasks.data]);
  const column = epicColumn({
    projectId: props.projectId,
    epics: data?.epics ?? [],
    cards: tasks.data,
    seenKnown: false,
    epicId: null,
  });
  const rowsOf = (listed: typeof column.open) =>
    listed.flatMap((row) => (row.epic === undefined ? [] : [{ ...row, epic: row.epic }]));
  const open = rowsOf(column.open);
  const closed = rowsOf(column.closed);
  const failed = data?.failed === true;
  if (open.length === 0 && closed.length === 0 && !failed) return null;
  return (
    <SettingsSection id="rumo-project-epics" title="Epics" count={open.length}>
      {failed ? <LoadFailed onRetry={data.retry}>{EPICS_FAILED}</LoadFailed> : null}
      {open.length === 0 ? null : (
        <ul className="rumo-settings-rows" aria-label="Epics">
          {open.map((row) => (
            <EpicItem
              key={row.epic.id}
              epic={row.epic}
              meta={openCounts(
                tasks.data === undefined ? 0 : (row.open ?? 0),
                row.counts.needsMe,
                blocked.get(row.epic.id) ?? 0,
              )}
            />
          ))}
        </ul>
      )}
      {closed.length === 0 ? null : (
        <>
          <div className="rumo-settings-band">
            <h3 className="rumo-overline">Closed epics · {closed.length}</h3>
          </div>
          <ul className="rumo-settings-rows" aria-label="Closed epics">
            {closed.map((row) => (
              <EpicItem
                key={row.epic.id}
                epic={row.epic}
                meta={
                  row.epic.closedAt === null
                    ? []
                    : [{ text: `Closed ${addedOn(row.epic.closedAt)}` }]
                }
              />
            ))}
          </ul>
        </>
      )}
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
  const failed = data?.failed === true;
  if (schedules.length === 0 && !failed) return null;
  return (
    <SettingsSection
      id="rumo-project-schedules"
      title="Schedules"
      action={
        props.archived ? undefined : (
          <Link className="rumo-settings-link-end" to="/automation" onClick={show}>
            {schedules.length === 0
              ? 'Open in Automation'
              : `${schedules.length} ${schedules.length === 1 ? 'schedule' : 'schedules'}`}
            <CaretRight size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          </Link>
        )
      }
    >
      {failed ? <LoadFailed onRetry={data.retry}>{SCHEDULES_FAILED}</LoadFailed> : null}
      {schedules.length === 0 ? null : (
        <ul className="rumo-settings-rows" aria-label="Schedules">
          {schedules.map((view) => (
            <li key={view.wire.id} className="rumo-settings-row-item">
              <EntityGlyph
                value={view.icon}
                fallback={<CalendarDots size={ICON} weight="bold" aria-hidden="true" />}
              />
              <div className="rumo-settings-row-body">
                <div className="rumo-settings-row-head">
                  <span className="rumo-settings-row-title">{view.title}</span>
                  {view.wire.paused ? <StatusBadge status="paused" /> : null}
                  {view.wire.ended ? <StatusBadge status="ended" /> : null}
                </div>
                <span className="rumo-settings-row-meta">
                  <span>{repeatText(view.wire, schedules)}</span>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}
