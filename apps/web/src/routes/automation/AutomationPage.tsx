import { Button, Select } from '@mantine/core';
import { useId, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

import {
  CalendarBlank,
  CaretDown,
  Check,
  Desktop,
  FunnelSimpleX,
  Pulse,
  WifiSlash,
} from '../../components/icons.js';
import { usePageTitle } from '../../components/index.js';
import { focusPageStart } from '../../components/page-start.js';
import { useMachinePresence } from '../../components/machines/index.js';
import { Segments } from '../../new-task/index.js';
import { useProjectFilter, useProjects } from '../../projects/index.js';
import { useNow } from '../../time/clock.js';
import {
  ALL_MACHINES,
  MACHINE_PARAM,
  SCHEDULE_PARAM,
  VIEW_PARAM,
  emptyFeedsTitle,
  emptySchedulesTitle,
  feedGroups,
  hasNoPinned,
  machineOptions,
  scheduleGroups,
  scheduleHref,
  viewOf,
  type AutomationView,
} from './automation-model.js';
import './automation.css';
import { useFeeds } from './feed-data.js';
import { FeedsSection } from './FeedsSection.js';
import { useSchedules } from './schedule-data.js';
import { ScheduleDetail } from './ScheduleDetail.js';
import { SchedulesSection } from './SchedulesSection.js';

const ICON = 'var(--rumo-icon-md)';
const ALL_VALUE = '';

const SMALL_ICON = 'var(--rumo-icon-sm)';

const VIEWS: readonly { value: AutomationView; label: string; icon: ReactNode }[] = [
  {
    value: 'schedules',
    label: 'Schedules',
    icon: <CalendarBlank size={SMALL_ICON} weight="bold" aria-hidden="true" />,
  },
  {
    value: 'feeds',
    label: 'Feeds',
    icon: <Pulse size={SMALL_ICON} weight="bold" aria-hidden="true" />,
  },
];

export function AutomationPage(): ReactNode {
  usePageTitle('Automation');
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const raw = params.get(MACHINE_PARAM);
  const machine = raw === null || raw === '' ? null : raw;
  const view = viewOf(params.get(VIEW_PARAM));
  const opened = view === 'schedules' ? params.get(SCHEDULE_PARAM) : null;
  const { projectId } = useProjectFilter();
  const projects = useProjects();
  const project =
    projectId === null
      ? null
      : (projects?.projects?.find((entry) => entry.id === projectId)?.label ?? null);
  const schedules = useSchedules(opened === null ? projectId : null);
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

  const chooseView = (value: AutomationView): void =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value === 'feeds') next.set(VIEW_PARAM, value);
      else next.delete(VIEW_PARAM);
      return next;
    });

  const groups = scheduleGroups(schedules?.schedules ?? [], machine);
  const shownFeeds = feeds?.machines === undefined ? null : feedGroups(feeds.machines, machine);
  const options = machineOptions(
    machines.map((entry) => ({
      name: entry.machine.name,
      online: entry.online,
      stopped: Boolean(entry.stopped),
    })),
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

  const pinnedCount = groups.find((group) => group.kind === 'pinned')?.schedules.length ?? 0;
  const chosen = options.find((option) => option.name === machine);

  if (opened !== null) {
    return (
      <div className="rumo-auto">
        <ScheduleDetail
          key={opened}
          id={opened}
          data={schedules}
          projects={projects?.projects}
          machines={machines}
          onlineWithinSeconds={presence.onlineWithinSeconds}
          now={now}
          search={params.toString()}
          onRemoved={() => {
            void navigate(scheduleHref(null, params.toString()), { replace: true });
            focusPageStart();
          }}
        />
      </div>
    );
  }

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
        <Segments label="Automation" value={view} options={VIEWS} onChange={chooseView} />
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
            data-online={chosen?.online === true ? '' : undefined}
            data-chosen={machine === null ? undefined : ''}
            comboboxProps={{ width: 'max-content', position: 'bottom-end' }}
            rightSection={
              <span className="rumo-auto-pill-end">
                {chosen?.online === true ? (
                  <span className="rumo-auto-pill-online">
                    <span className="rumo-auto-dot" />
                    online
                  </span>
                ) : null}
                <CaretDown size={SMALL_ICON} weight="bold" aria-hidden="true" />
              </span>
            }
            rightSectionPointerEvents="none"
            value={machine ?? ALL_VALUE}
            data={[
              { value: ALL_VALUE, label: ALL_MACHINES },
              ...options.map((option) => ({ value: option.name, label: option.name })),
            ]}
            leftSection={
              chosen?.online === false ? (
                <WifiSlash size={SMALL_ICON} weight="bold" aria-hidden="true" />
              ) : (
                <Desktop size={SMALL_ICON} weight="bold" aria-hidden="true" />
              )
            }
            renderOption={({ option, checked }) => {
              const found = options.find((entry) => entry.name === option.value);
              return (
                <span
                  className="rumo-auto-option"
                  data-after-all={option.value === ALL_VALUE ? '' : undefined}
                >
                  {found?.online === false ? (
                    <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
                  ) : (
                    <Desktop size={ICON} weight="bold" aria-hidden="true" />
                  )}
                  <span className="rumo-auto-option-name">{option.label}</span>
                  {found?.online === true ? <span className="rumo-auto-state">online</span> : null}
                  {found?.online === false ? (
                    <span className="rumo-auto-state" data-offline="">
                      {found.stopped === true ? 'stopped' : 'offline'}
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
        <div className="rumo-auto-card rumo-auto-empty">
          <Desktop size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
          <h2>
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
          projectId={projectId}
          projects={projects?.projects}
          machines={machines}
          onlineWithinSeconds={presence.onlineWithinSeconds}
          now={now}
          search={params.toString()}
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
      {view === 'feeds' && machine !== null && pinnedCount > 0 ? (
        <p className="rumo-auto-pinned">
          <CalendarBlank size={SMALL_ICON} weight="bold" aria-hidden="true" />
          <span>
            <Link to={scheduleHref(null, params.toString())} className="rumo-auto-link">
              Schedules
            </Link>
            : {pinnedCount} pinned to {machine}
          </span>
        </p>
      ) : null}
    </div>
  );
}
