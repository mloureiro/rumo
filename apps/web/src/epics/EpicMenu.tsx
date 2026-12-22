import { Menu, UnstyledButton, VisuallyHidden } from '@mantine/core';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';

import { Archive, CaretDown, Plus, WarningCircle } from '../components/icons.js';
import { useCompactShell } from '../components/layout-tier.js';
import { useTaskList } from '../tasks/task-list.js';
import '../projects/project-menu.css';
import { useProjectFilter } from '../projects/project-filter.js';
import { needsMeByEpic } from './epic-counts.js';
import { EpicGlyph } from './EpicGlyph.js';
import { useEpicFilter } from './epic-filter.js';
import './epic-menu.css';
import type { EpicEntry } from './fetch-epics.js';
import { NEW_EPIC_LABEL } from './new-epic-action.js';
import { NewEpicDialog } from './NewEpicDialog.js';
import { useEpics } from './use-epics.js';

export const ALL_EPICS_LABEL = 'All epics';
export const INERT_TITLE = 'Epics apply to Board, Backlog and Closed';

const INERT_PATHS = [/^\/settings(\/|$)/, /^\/tasks\//, /^\/automation(\/|$)/];

function NeedsMe(props: { readonly value: number | undefined }): ReactNode {
  if (props.value === undefined || props.value <= 0) return null;
  return (
    <>
      <span className="rumo-epic-needs" aria-hidden="true">
        <WarningCircle size="var(--rumo-icon-sm)" weight="fill" />
        {props.value}
      </span>
      <VisuallyHidden>{`${props.value} need you`}</VisuallyHidden>
    </>
  );
}

function EpicItem(props: {
  readonly epic: EpicEntry;
  readonly current: boolean;
  readonly needsMe: number | undefined;
  readonly onPick: () => void;
}): ReactNode {
  const { epic, current } = props;
  return (
    <Menu.Item
      className="rumo-project-item rumo-epic-item"
      leftSection={<EpicGlyph epic={epic} />}
      rightSection={epic.closed ? null : <NeedsMe value={props.needsMe} />}
      aria-current={current ? 'true' : undefined}
      data-current={current ? 'true' : undefined}
      onClick={props.onPick}
    >
      {epic.label}
    </Menu.Item>
  );
}

export function EpicMenu(): ReactNode {
  const data = useEpics();
  const { projectId } = useProjectFilter();
  const { epicId, choose } = useEpicFilter();
  const { tasks } = useTaskList();
  const compact = useCompactShell();
  const { pathname } = useLocation();
  const [opened, setOpened] = useState(false);
  const [closedShown, setClosedShown] = useState(false);
  const [creating, setCreating] = useState(false);
  const pill = useRef<HTMLButtonElement>(null);
  const needsMe = useMemo(() => needsMeByEpic(tasks.data), [tasks.data]);
  const inProject = useMemo(
    () => (data?.epics ?? []).filter((epic) => epic.projectId === projectId),
    [data?.epics, projectId],
  );
  if (data === null || projectId === null || data.epics === undefined) return null;
  if (inProject.length === 0 && !data.canCreate) return null;
  const open = inProject.filter((epic) => !epic.closed);
  const closed = inProject.filter((epic) => epic.closed);
  const current = inProject.find((epic) => epic.id === epicId);
  const inert = INERT_PATHS.some((path) => path.test(pathname));
  const label = current?.label ?? ALL_EPICS_LABEL;
  const picked = (id: string | null) => (): void => choose(id);
  const create = async (name: string, icon: string | null): Promise<void> => {
    const id = crypto.randomUUID();
    await data.actions.create({ id, projectId, name, icon });
    choose(id);
  };
  return (
    <>
      <Menu opened={opened && !inert} onChange={setOpened} position="bottom-start" width={300}>
        <Menu.Target>
          <UnstyledButton
            ref={pill}
            className="rumo-project-pill rumo-epic-pill"
            data-compact={compact ? 'true' : undefined}
            data-chosen={current === undefined ? undefined : 'true'}
            aria-label={`Epic: ${label}`}
            title={inert ? INERT_TITLE : undefined}
            disabled={inert}
          >
            <EpicGlyph epic={current} />
            <span className="rumo-project-pill-label">{label}</span>
            <CaretDown size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          </UnstyledButton>
        </Menu.Target>
        <Menu.Dropdown className="rumo-project-menu" data-compact={compact ? 'true' : undefined}>
          <Menu.Item
            className="rumo-project-item"
            leftSection={<EpicGlyph epic={undefined} />}
            aria-current={current === undefined ? 'true' : undefined}
            data-current={current === undefined ? 'true' : undefined}
            onClick={picked(null)}
          >
            {ALL_EPICS_LABEL}
          </Menu.Item>
          <Menu.Divider />
          {open.map((epic) => (
            <EpicItem
              key={epic.id}
              epic={epic}
              current={epic.id === epicId}
              needsMe={needsMe.get(epic.id)}
              onPick={picked(epic.id)}
            />
          ))}
          {closed.length === 0 ? null : (
            <>
              {open.length === 0 ? null : <Menu.Divider />}
              <Menu.Item
                className="rumo-project-item"
                closeMenuOnClick={false}
                leftSection={
                  <Archive size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                }
                rightSection={
                  <CaretDown
                    className="rumo-epic-disclosure"
                    data-open={closedShown ? 'true' : undefined}
                    size="var(--rumo-icon-sm)"
                    weight="bold"
                    aria-hidden="true"
                  />
                }
                aria-expanded={closedShown}
                onClick={() => setClosedShown((shown) => !shown)}
              >
                {`Closed · ${closed.length}`}
              </Menu.Item>
              {closedShown
                ? closed.map((epic) => (
                    <EpicItem
                      key={epic.id}
                      epic={epic}
                      current={epic.id === epicId}
                      needsMe={undefined}
                      onPick={picked(epic.id)}
                    />
                  ))
                : null}
            </>
          )}
          {!data.canCreate ? null : (
            <>
              {inProject.length === 0 ? null : <Menu.Divider />}
              <Menu.Item
                className="rumo-project-new"
                leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
                onClick={() => {
                  pill.current?.focus();
                  setCreating(true);
                }}
              >
                {NEW_EPIC_LABEL}
              </Menu.Item>
            </>
          )}
        </Menu.Dropdown>
      </Menu>
      <NewEpicDialog opened={creating} onClose={() => setCreating(false)} create={create} />
    </>
  );
}
