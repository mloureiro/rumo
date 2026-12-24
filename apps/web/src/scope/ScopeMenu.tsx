import { Modal, Popover, UnstyledButton } from '@mantine/core';
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useLocation, useNavigationType } from 'react-router';

import { CaretDown, FolderSimple } from '../components/icons.js';
import { IconGlyph } from '../components/IconGlyph.js';
import { usePhone } from '../components/layout-tier.js';
import { isNewTaskKey, useNewTask } from '../components/new-task.js';
import { EpicGlyph } from '../epics/EpicGlyph.js';
import { useClearEpicChoices, useEpicFilter } from '../epics/epic-filter.js';
import { NewEpicDialog } from '../epics/NewEpicDialog.js';
import { useEpics } from '../epics/use-epics.js';
import { newProjectId } from '../projects/new-project-id.js';
import { NewProjectDialog } from '../projects/NewProjectDialog.js';
import { useProjectChoices, useProjectFilter } from '../projects/project-filter.js';
import { useProjects } from '../projects/use-projects.js';
import { ServerScope, featuresOf, useServers } from '../servers/index.js';
import { EPICS_FEATURE } from '../tasks/task-list.js';
import { ITEM_SELECTOR, currentRowOf, focusRow } from './focus-row.js';
import { ALL_SERVERS_LABEL, SCOPE_LABEL, SOME_PROJECTS_LABEL, scopeParts } from './scope-model.js';
import './scope.css';
import {
  EpicColumn,
  EpicNoteColumn,
  ProjectColumn,
  ServerColumn,
  linkOf,
  type ColumnFocus,
  type ScopeLevel,
} from './ScopeColumn.js';

const UNSCOPED_PATHS = [/^\/settings(\/|$)/, /^\/tasks\//];

const STEPS: Readonly<Record<string, number>> = { ArrowUp: -1, ArrowDown: 1 };
const SIDES: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1 };

function rowFor(menu: Element, row: HTMLElement, key: string): HTMLElement | undefined {
  const column = row.closest('[data-scope-column]');
  if (column === null) return undefined;
  const rows = [...column.querySelectorAll<HTMLElement>(ITEM_SELECTOR)];
  const at = rows.indexOf(row);
  if (key === 'Home') return rows[0];
  if (key === 'End') return rows.at(-1);
  const step = STEPS[key];
  if (step !== undefined) return rows[at + step];
  const side = SIDES[key];
  if (side === undefined) return undefined;
  const columns = [...menu.querySelectorAll('[data-scope-column]')].filter(
    (entry) => entry.querySelector(ITEM_SELECTOR) !== null,
  );
  const next = columns[columns.indexOf(column) + side];
  return next === undefined ? undefined : (currentRowOf(next) ?? undefined);
}

function tabStop(menu: Element, from: Element, back: boolean): HTMLElement | undefined {
  const stops = [...menu.querySelectorAll<HTMLElement>('button:not(:disabled)')];
  const at = stops.indexOf(from as HTMLElement);
  if (at < 0) return back ? stops.at(-1) : stops[0];
  return stops[(at + (back ? -1 : 1) + stops.length) % stops.length];
}

function CreateProject(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
}): ReactNode {
  const data = useProjects();
  if (data === null) return null;
  return (
    <NewProjectDialog
      opened={props.opened}
      onClose={props.onClose}
      create={(name, icon) => data.actions.create({ id: newProjectId(), name, icon })}
    />
  );
}

export function ScopeMenu(): ReactNode {
  const { servers, viewed, selection, active, select, connectionOf } = useServers();
  const projects = useProjects();
  const epics = useEpics();
  const { projectId } = useProjectFilter();
  const { epicId, choose } = useEpicFilter();
  const projectChoiceOf = useProjectChoices();
  const clearEpics = useClearEpicChoices();
  const { enabled: canCompose } = useNewTask();
  const phone = usePhone();
  const { pathname, key: entry } = useLocation();
  const navigation = useNavigationType();
  const [opened, setOpened] = useState(false);
  const [opening, setOpening] = useState(true);
  const [initial, setInitial] = useState<ScopeLevel>('project');
  const [pending, setPending] = useState<ScopeLevel | null>(null);
  const [creating, setCreating] = useState<{ readonly projectOn: string | null } | null>(null);
  const pill = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const several = servers.length > 1;
  const unscoped = UNSCOPED_PATHS.some((path) => path.test(pathname));
  const blocked = unscoped && !several;
  const open = opened && !blocked;

  useEffect(() => {
    if (navigation !== 'POP') return;
    setOpened(false);
    setPending(null);
  }, [entry, navigation]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: globalThis.KeyboardEvent): void => {
      const dialog = menu.current?.closest('[role="dialog"]');
      if (event.key === 'Tab' && dialog) {
        event.preventDefault();
        const next = tabStop(dialog, event.target as HTMLElement, event.shiftKey);
        if (next !== undefined) focusRow(next);
      }
      if (canCompose && isNewTaskKey(event)) {
        pill.current?.focus({ preventScroll: true });
        setOpened(false);
        setPending(null);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, canCompose]);

  if (projects === null && servers.length <= 1) return null;

  const single = viewed.length === 1;
  const all = several && selection === null;

  const project = projects?.projects?.find((entry) => entry.id === projectId && !entry.archived);
  const epic = epics?.epics?.find((entry) => entry.id === epicId);
  const serverName = !several
    ? null
    : selection === null
      ? ALL_SERVERS_LABEL
      : (active?.name ?? null);
  const narrowed = all && viewed.some((server) => projectChoiceOf(server.id) !== null);
  const someProjects = narrowed ? SOME_PROJECTS_LABEL : null;
  const parts = scopeParts({
    server: serverName,
    project: all ? someProjects : (project?.label ?? null),
    epic: all ? null : (epic?.label ?? null),
  });
  const silent = viewed.some((server) => linkOf(connectionOf(server.id)) === 'silent');
  const offersEpics = (serverId: string): boolean =>
    featuresOf(connectionOf(serverId)).includes(EPICS_FEATURE);

  const deepest = (): ScopeLevel => {
    if (unscoped) return 'server';
    if (single && epic !== undefined) return 'epic';
    if (projectId !== null) return 'project';
    return several ? 'server' : 'project';
  };
  const show = (): void => {
    const level = deepest();
    setInitial(level);
    setPending(level);
    setOpening(true);
    setOpened(true);
  };
  const close = (): void => {
    setOpened(false);
    setPending(null);
    pill.current?.focus({ preventScroll: true });
  };
  const create = (projectOn: string | null): void => {
    close();
    setCreating({ projectOn });
  };
  const want = (level: ScopeLevel): void => {
    setOpening(false);
    setPending(level);
  };
  const focus: ColumnFocus = {
    initial,
    pending,
    opening,
    want,
    done: () => setPending(null),
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    setPending(null);
    if (event.key === 'Escape' && !phone) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const row = (event.target as HTMLElement).closest<HTMLElement>(ITEM_SELECTOR);
    if (row === null || menu.current === null) return;
    if (!(
      event.key in STEPS ||
      event.key in SIDES ||
      event.key === 'Home' ||
      event.key === 'End'
    )) {
      return;
    }
    event.preventDefault();
    const next = rowFor(menu.current, row, event.key);
    if (next !== undefined) focusRow(next);
  };

  const columns = (
    <div ref={menu} className="rumo-scope-menu" tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="rumo-scope-columns">
        {several ? (
          <ServerColumn
            focus={focus}
            onPick={(serverId) => {
              select(serverId);
              if (serverId === null) clearEpics(servers.map((server) => server.id));
              want('project');
            }}
          />
        ) : null}
        {unscoped ? null : (
          <ProjectColumn
            focus={focus}
            onPicked={(serverId) => {
              if (offersEpics(serverId)) want('epic');
            }}
            onCreate={create}
          />
        )}
        {unscoped ? null : single ? (
          <EpicColumn
            focus={focus}
            onPick={(next) => {
              choose(next);
              close();
            }}
            onCreate={() => create(null)}
          />
        ) : viewed.some((server) => offersEpics(server.id)) ? (
          <EpicNoteColumn />
        ) : null}
      </div>
      <p className="rumo-scope-foot">Filters Board, List and Automation.</p>
    </div>
  );

  const target = (
    <UnstyledButton
      ref={pill}
      className="rumo-scope-pill"
      aria-label={`${SCOPE_LABEL}: ${parts.join(', ')}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      disabled={blocked}
      title={parts.join(' › ')}
      onClick={() => (open ? close() : show())}
    >
      <span className="rumo-scope-dot" data-silent={silent ? 'true' : undefined} />
      {parts.map((part, index) => {
        const level =
          serverName !== null && index === 0
            ? 'server'
            : index === (serverName === null ? 0 : 1)
              ? 'project'
              : 'epic';
        return (
          <Fragment key={level}>
            {index === 0 ? null : (
              <span className="rumo-scope-sep" data-after={level} aria-hidden="true">
                ›
              </span>
            )}
            <span className="rumo-scope-level" data-level={level}>
              {level === 'project' && !all && project !== undefined && project.icon !== null ? (
                <span className="rumo-detail-pill-emoji" aria-hidden="true">
                  <IconGlyph
                    value={project.icon}
                    fallback={<FolderSimple size="1em" weight="bold" />}
                  />
                </span>
              ) : null}
              {level === 'epic' && epic !== undefined && epic.icon !== null ? (
                <EpicGlyph epic={epic} />
              ) : null}
              <span className="rumo-scope-text">{part}</span>
            </span>
          </Fragment>
        );
      })}
      <CaretDown size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
    </UnstyledButton>
  );

  return (
    <>
      {phone ? (
        <>
          {target}
          <Modal
            opened={open}
            onClose={close}
            title={SCOPE_LABEL}
            fullScreen
            returnFocus={false}
            trapFocus={false}
          >
            {columns}
          </Modal>
        </>
      ) : (
        <Popover
          opened={open}
          onChange={(next) => {
            if (!next) setOpened(false);
          }}
          position="bottom-start"
          withRoles={false}
          closeOnEscape={false}
          returnFocus={false}
          shadow="md"
        >
          <Popover.Target>{target}</Popover.Target>
          <Popover.Dropdown className="rumo-scope-dropdown" role="dialog" aria-label={SCOPE_LABEL}>
            {columns}
          </Popover.Dropdown>
        </Popover>
      )}
      {servers.map((server) => (
        <ServerScope key={server.id} server={server}>
          <CreateProject
            opened={creating?.projectOn === server.id}
            onClose={() => setCreating(null)}
          />
        </ServerScope>
      ))}
      {epics === null || projectId === null ? null : (
        <NewEpicDialog
          opened={creating !== null && creating.projectOn === null}
          onClose={() => setCreating(null)}
          create={async (name, icon) => {
            const id = crypto.randomUUID();
            await epics.actions.create({ id, projectId, name, icon });
            choose(id);
          }}
        />
      )}
    </>
  );
}
