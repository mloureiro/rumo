import { Button, SegmentedControl, Select } from '@mantine/core';
import { useId, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';

import {
  CalendarDots,
  CaretDown,
  Check,
  Desktop,
  FunnelSimpleX,
  Rss,
  SquaresFour,
  WifiSlash,
} from '../../components/icons.js';
import { usePageTitle } from '../../components/index.js';
import { useMachinePresence } from '../../components/machines/index.js';
import { useProjectFilter, useProjects } from '../../projects/index.js';
import { useNow } from '../../time/clock.js';
import {
  ALL_MACHINES,
  MACHINE_PARAM,
  VIEW_PARAM,
  emptyFeedsTitle,
  emptySchedulesTitle,
  feedGroups,
  hasNoPinned,
  machineOptions,
  scheduleGroups,
  viewOf,
} from './automation-model.js';
import './automation.css';
import { useFeeds } from './feed-data.js';
import { FeedsSection } from './FeedsSection.js';
import { useSchedules } from './schedule-data.js';
import { SchedulesSection } from './SchedulesSection.js';

const ICON = 'var(--rumo-icon-md)';
const ALL_VALUE = '';

const viewLabel = (Glyph: typeof Rss, name: string): ReactNode => (
  <span className="rumo-auto-view">
    <Glyph size={ICON} weight="bold" aria-hidden="true" />
    {name}
  </span>
);

const VIEWS = [
  { value: 'schedules', label: viewLabel(CalendarDots, 'Schedules') },
  { value: 'feeds', label: viewLabel(Rss, 'Feeds') },
];

export function AutomationPage(): ReactNode {
  usePageTitle('Automation');
  const [params, setParams] = useSearchParams();
  const raw = params.get(MACHINE_PARAM);
  const machine = raw === null || raw === '' ? null : raw;
  const view = viewOf(params.get(VIEW_PARAM));
  const { projectId } = useProjectFilter();
  const projects = useProjects();
  const project =
    projectId === null
      ? null
      : (projects?.projects?.find((entry) => entry.id === projectId)?.label ?? null);
  const schedules = useSchedules(projectId);
  const feeds = useFeeds();
  const presence = useMachinePresence();
  const machines = presence.machines ?? [];
  const now = useNow();
  const filterId = useId();

  const chooseMachine = (value: string | null): void =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value === null || value === ALL_VALUE) next.delete(MACHINE_PARAM);
        else next.set(MACHINE_PARAM, value);
        return next;
      },
      { replace: true },
    );

  const chooseView = (value: string): void =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value === 'feeds') next.set(VIEW_PARAM, value);
      else next.delete(VIEW_PARAM);
      return next;
    });

  const groups = scheduleGroups(schedules?.schedules ?? [], machine);
  const shownFeeds = feeds?.machines === undefined ? null : feedGroups(feeds.machines, machine);
  const options = machineOptions(
    machines.map((entry) => ({ name: entry.machine.name, online: entry.online })),
    schedules?.schedules ?? [],
    feeds?.machines ?? [],
    machine,
  );
  const noteShown =
    machine !== null &&
    (view === 'feeds'
      ? shownFeeds?.length === 0 && feeds?.failed !== true
      : schedules?.schedules !== undefined && hasNoPinned(groups));
  const hasAny = groups.some((group) => group.kind === 'any');

  return (
    <div className="rumo-auto">
      <div>
        <h1 className="rumo-auto-heading">Automation</h1>
        <p className="rumo-auto-intro">
          Work that creates tasks by itself. A schedule repeats a task you wrote. A feed asks
          another tool for items on a machine and makes one task per item.
        </p>
      </div>
      <div className="rumo-auto-bar">
        <SegmentedControl
          className="rumo-auto-views"
          aria-label="Automation"
          data={VIEWS}
          value={view}
          onChange={chooseView}
        />
        <div className="rumo-auto-filter">
          <label htmlFor={filterId}>Machine</label>
          <Select
            id={filterId}
            allowDeselect={false}
            classNames={{
              input: 'rumo-auto-pill',
              dropdown: 'rumo-auto-menu',
              option: 'rumo-auto-menu-option',
            }}
            comboboxProps={{ width: 'max-content', position: 'bottom-end' }}
            rightSection={<CaretDown size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />}
            rightSectionPointerEvents="none"
            value={machine ?? ALL_VALUE}
            data={[
              { value: ALL_VALUE, label: ALL_MACHINES },
              ...options.map((option) => ({ value: option.name, label: option.name })),
            ]}
            leftSection={
              machine === null ? (
                <SquaresFour size={ICON} weight="bold" aria-hidden="true" />
              ) : options.find((option) => option.name === machine)?.online === false ? (
                <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
              ) : (
                <Desktop size={ICON} weight="bold" aria-hidden="true" />
              )
            }
            renderOption={({ option, checked }) => {
              const found = options.find((entry) => entry.name === option.value);
              return (
                <span
                  className="rumo-auto-option"
                  data-after-all={option.value === ALL_VALUE ? '' : undefined}
                >
                  {option.value === ALL_VALUE ? (
                    <SquaresFour size={ICON} weight="bold" aria-hidden="true" />
                  ) : found?.online === false ? (
                    <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
                  ) : (
                    <Desktop size={ICON} weight="bold" aria-hidden="true" />
                  )}
                  <span className="rumo-auto-option-name">{option.label}</span>
                  {found?.online === true ? <span className="rumo-auto-state">online</span> : null}
                  {found?.online === false ? (
                    <span className="rumo-auto-state" data-offline="">
                      offline
                    </span>
                  ) : null}
                  {checked === true ? (
                    <Check
                      className="rumo-auto-tick"
                      size={ICON}
                      weight="bold"
                      aria-hidden="true"
                    />
                  ) : null}
                </span>
              );
            }}
            onChange={chooseMachine}
          />
        </div>
      </div>
      {noteShown && machine !== null ? (
        <div className="rumo-auto-empty">
          <h2>
            <Desktop size={ICON} weight="bold" aria-hidden="true" />
            {view === 'feeds' ? emptyFeedsTitle(machine) : emptySchedulesTitle(machine, project)}
          </h2>
          <p>
            {view === 'feeds' ? (
              <>
                Set up a feed on it with <code>rumo feeds add &lt;name&gt; &lt;file&gt;</code>.
              </>
            ) : (
              <>
                Pin a schedule to it with Runs on.
                {hasAny
                  ? ` Schedules that run on any machine are below: ${machine} may take them.`
                  : ''}
              </>
            )}
          </p>
          <div>
            <Button
              variant="default"
              leftSection={<FunnelSimpleX size={ICON} weight="bold" aria-hidden="true" />}
              onClick={() => chooseMachine(null)}
            >
              Show all machines
            </Button>
          </div>
        </div>
      ) : null}
      {view === 'schedules' ? (
        <SchedulesSection
          data={schedules}
          groups={groups}
          machine={machine}
          project={project}
          projects={projectId === null ? projects?.projects : undefined}
          machines={machines}
          onlineWithinSeconds={presence.onlineWithinSeconds}
          now={now}
        />
      ) : null}
      {view === 'feeds' && !noteShown ? (
        <FeedsSection
          data={feeds}
          machine={machine}
          projectSelected={projectId !== null}
          now={now}
        />
      ) : null}
    </div>
  );
}
