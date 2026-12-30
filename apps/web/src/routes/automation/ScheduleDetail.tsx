import type { Priority } from '@rumo/contract';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import {
  ArrowDown,
  ArrowUp,
  CaretLeft,
  Clock,
  Equals,
  Flame,
  GitBranch,
  Repeat,
} from '../../components/icons.js';
import {
  FormFailure,
  LoadFailed,
  LoadingShape,
  PRIORITY_LABELS,
  STATUS_LOOKS,
  StatusBadge,
} from '../../components/index.js';
import { EntityGlyph } from '../../components/IconGlyph.js';
import type { PresentMachine } from '../../components/machines/index.js';
import { directoryOf, useRunsOnData } from '../../components/runs-on/index.js';
import type { ProjectEntry } from '../../projects/index.js';
import { CLAUDE_DEFAULT } from '../../run-defaults/index.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { parseTime } from '../../time/format.js';
import { modelOptions } from '../task/details-model.js';
import { momentText, scheduleHref } from './automation-model.js';
import { useScheduleControls } from './schedule-controls.js';
import type { SchedulesData } from './schedule-data.js';
import {
  endTexts,
  followersOf,
  followsText,
  nextRunText,
  placeOf,
  repeatText,
} from './schedule-model.js';
import { useScheduleTasks } from './schedule-tasks.js';
import { PlaceText, ProjectName, ScheduleActions, ScheduleName } from './ScheduleParts.js';

export const TASKS_FAILED = 'The tasks could not be loaded.';
export const UNREADABLE_PROMPT = 'The prompt cannot be read here.';
export const NO_TASKS = 'No open tasks.';
export const SCHEDULE_GONE = 'This schedule is no longer here.';

const ICON = 'var(--rumo-icon-sm)';

const taskTimes = (card: BoardCard, now: number): string | null => {
  const { task } = card;
  const due = parseTime(task.notBefore ?? task.createdAt);
  const started = task.status === 'running' ? parseTime(task.runStartedAt) : null;
  const parts = [
    ...(due === null ? [] : [momentText(due, now)]),
    ...(started === null ? [] : [`started ${momentText(started, now)}`]),
  ];
  return parts.length === 0 ? null : parts.join(' · ');
};

const OCCUPIES = ['running', 'waiting', 'needs-me'];

const slotSentence = (
  card: BoardCard,
  cards: readonly BoardCard[],
  most: number | null,
): string | null => {
  if (card.task.held !== true || most === null) return null;
  const ahead = cards.find((other) => OCCUPIES.includes(other.task.status));
  if (ahead === undefined) return null;
  const status = STATUS_LOOKS[ahead.task.status].label.toLowerCase();
  return `Waits until ${ahead.title} (${status}) ends: this schedule runs ${most} at once.`;
};

const PRIORITY_ICONS = { urgent: Flame, high: ArrowUp, normal: Equals, low: ArrowDown } as const;

function PriorityGlyph(props: { readonly priority: Priority }): ReactNode {
  const Glyph = PRIORITY_ICONS[props.priority];
  return <Glyph size={ICON} weight="bold" aria-hidden="true" />;
}

function TaskRow(props: {
  readonly card: BoardCard;
  readonly note: string | null;
  readonly slot: string | null;
  readonly now: number;
}): ReactNode {
  const { card, note, slot, now } = props;
  const look = STATUS_LOOKS[card.task.status];
  const Glyph = look.icon;
  const times = taskTimes(card, now);
  return (
    <li className="rumo-auto-task">
      <Glyph
        size="var(--rumo-icon-md)"
        weight={look.weight}
        color={look.color}
        aria-hidden="true"
      />
      <div className="rumo-auto-task-main">
        <Link to={`/tasks/${card.task.id}`} className="rumo-auto-task-title">
          <EntityGlyph value={card.icon} />
          <span>{card.title}</span>
        </Link>
        <div className="rumo-auto-task-meta">
          <StatusBadge status={card.task.status} shape="tag" />
          {note === null ? null : <span>{note}</span>}
          {times === null ? null : <span>{times}</span>}
        </div>
        {slot === null ? null : <p className="rumo-auto-task-slot">{slot}</p>}
      </div>
    </li>
  );
}

export function ScheduleDetail(props: {
  readonly id: string;
  readonly data: SchedulesData | null;
  readonly projects: readonly ProjectEntry[] | undefined;
  readonly machines: readonly PresentMachine[];
  readonly onlineWithinSeconds: number | null;
  readonly now: number;
  readonly search: string;
  readonly onRemoved: () => void;
}): ReactNode {
  const { id, data, projects, machines, onlineWithinSeconds, now, search, onRemoved } = props;
  const tasks = useScheduleTasks(machines, onlineWithinSeconds, now);
  const places = useRunsOnData('');
  const controls = useScheduleControls(data, onRemoved);
  const listed = data?.schedules ?? [];
  const view = listed.find((candidate) => candidate.wire.id === id);
  const back = (
    <Link to={scheduleHref(null, search)} className="rumo-auto-back">
      <CaretLeft size={ICON} weight="bold" aria-hidden="true" />
      Schedules
    </Link>
  );
  if (view === undefined) {
    return (
      <div>
        {back}
        {data?.failed === true ? (
          <LoadFailed onRetry={data.retry}>The schedules could not be loaded.</LoadFailed>
        ) : data?.schedules === undefined ? (
          <LoadingShape shape="rows" />
        ) : (
          <p className="rumo-auto-note">{SCHEDULE_GONE}</p>
        )}
      </div>
    );
  }
  const { wire } = view;
  const project = projects?.find((entry) => entry.id === wire.projectId);
  const cards = tasks.of(id);
  const next = nextRunText(wire, listed, now);
  const current =
    wire.occurrenceTaskId === null || cards.some((card) => card.task.id === wire.occurrenceTaskId)
      ? null
      : wire.occurrenceTaskId;
  const model = modelOptions(wire.model).find((option) => option.value === (wire.model ?? ''));
  const facts: readonly (readonly [string, string])[] = [
    ['Priority', PRIORITY_LABELS[wire.priority]],
    ['Model', model?.label ?? CLAUDE_DEFAULT],
    ['Effort', wire.effort ?? CLAUDE_DEFAULT],
    ['Auto-done', wire.autoDone ? 'On' : 'Off'],
  ];
  return (
    <div>
      {back}
      <div className="rumo-auto-detail-head">
        <div>
          <h1 className="rumo-auto-heading rumo-auto-detail-title">
            <ScheduleName view={view} />
          </h1>
          <div className="rumo-auto-detail-meta">
            {project === undefined ? null : <ProjectName project={project} />}
            <span>
              <Repeat size={ICON} weight="bold" aria-hidden="true" />
              {repeatText(wire, listed)}
            </span>
            {endTexts(wire).map((end) => (
              <span key={end}>{end}</span>
            ))}
            <PlaceText
              machine={wire.machine}
              info={machines.find((entry) => entry.machine.name === wire.machine)}
              path={directoryOf(places.groups, placeOf(wire))?.directory.path ?? null}
            />
            {next === null || wire.after !== null ? null : (
              <span>
                <Clock size={ICON} weight="bold" aria-hidden="true" />
                Next run {next}
              </span>
            )}
            {wire.paused ? <StatusBadge status="paused" shape="tag" /> : null}
            {wire.ended ? <StatusBadge status="ended" shape="tag" /> : null}
          </div>
        </div>
        <ScheduleActions
          view={view}
          onPause={() => controls.pause(view)}
          onEdit={() => controls.edit(view)}
          onDelete={() => controls.remove(view)}
        />
      </div>
      <FormFailure reason={controls.failureOf(view)} />
      <div className="rumo-auto-detail-grid">
        <div className="rumo-auto-detail-column">
          <section className="rumo-auto-card" aria-labelledby="rumo-auto-detail-tasks">
            <h2 id="rumo-auto-detail-tasks" className="rumo-auto-card-head">
              {wire.maxConcurrent === null ? 'Tasks' : `Max at once: ${wire.maxConcurrent}`}
            </h2>
            {tasks.failed ? (
              <div className="rumo-auto-card-body">
                <LoadFailed onRetry={tasks.retry}>{TASKS_FAILED}</LoadFailed>
              </div>
            ) : null}
            {current === null ? null : (
              <div className="rumo-auto-card-body">
                <Link to={`/tasks/${current}`} className="rumo-auto-link">
                  Current task
                </Link>
              </div>
            )}
            {cards.length === 0 ? null : (
              <ul className="rumo-auto-tasks" aria-label={`Tasks of ${view.title}`}>
                {cards.map((card) => (
                  <TaskRow
                    key={card.task.id}
                    card={card}
                    note={tasks.noteOf(card)}
                    slot={slotSentence(card, cards, wire.maxConcurrent)}
                    now={now}
                  />
                ))}
              </ul>
            )}
            {cards.length === 0 && current === null && tasks.loaded && !tasks.failed ? (
              <p className="rumo-auto-card-body rumo-auto-note">{NO_TASKS}</p>
            ) : null}
          </section>
          <section className="rumo-auto-card" aria-labelledby="rumo-auto-detail-prompt">
            <h2 id="rumo-auto-detail-prompt" className="rumo-auto-card-head">
              Prompt
            </h2>
            <p className="rumo-auto-card-body rumo-auto-prompt">
              {view.prompt ?? UNREADABLE_PROMPT}
            </p>
          </section>
        </div>
        <div className="rumo-auto-detail-column">
          <section className="rumo-auto-card" aria-label="Settings">
            <dl className="rumo-auto-card-body rumo-auto-facts">
              {facts.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>
                    {name === 'Priority' ? <PriorityGlyph priority={wire.priority} /> : null}
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          {followersOf(id, listed).map((follower) => {
            const after = follower.wire.after as NonNullable<typeof follower.wire.after>;
            return (
              <section
                key={follower.wire.id}
                className="rumo-auto-card"
                aria-labelledby={`rumo-auto-follower-${follower.wire.id}`}
              >
                <h2
                  id={`rumo-auto-follower-${follower.wire.id}`}
                  className="rumo-auto-card-head rumo-auto-card-head-small"
                >
                  <GitBranch size={ICON} weight="bold" aria-hidden="true" />
                  <span>
                    {follower.title} runs {followsText(after)}
                  </span>
                </h2>
                <div className="rumo-auto-task">
                  <div className="rumo-auto-task-main">
                    <Link
                      to={scheduleHref(follower.wire.id, search)}
                      className="rumo-auto-task-title"
                    >
                      <ScheduleName view={follower} />
                    </Link>
                    <div className="rumo-auto-task-meta">
                      <span>{followsText(after)}</span>
                      {endTexts(follower.wire).map((end) => (
                        <span key={end}>{end}</span>
                      ))}
                    </div>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      </div>
      {controls.dialogs}
    </div>
  );
}
