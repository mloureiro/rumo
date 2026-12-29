import {
  MAX_INTERVAL_MS,
  MAX_SCHEDULE_CONCURRENT,
  MAX_SCHEDULE_TIMES,
  MIN_INTERVAL_MS,
  type Effort,
  type Priority,
  type UiScheduleUpdate,
  type WireSchedule,
} from '@rumo/contract';
import { bindings, seal, type Keys } from '@rumo/sealing';

import { attempt } from '../../tasks/card-model.js';
import { addedOn, dayTimeText, inText, parseTime, spanText } from '../../time/format.js';

export interface ScheduleView {
  readonly wire: WireSchedule;
  readonly title: string;
  readonly icon: string | null;
  readonly prompt: string | null;
  readonly agent: string | null;
}

export const UNREADABLE_SCHEDULE = 'Unreadable schedule';

const inputBinding = (id: string, agent: string | null, directoryId: string | null) =>
  bindings.input({ origin: { schedule: id }, creator: 'user', agent, directoryId });

const openPrompt = async (keys: Keys, wire: WireSchedule, agent: string | null) => {
  const directories = wire.directoryId === null ? [null] : [wire.directoryId, null];
  const agents = agent === null ? [null] : [agent, null];
  for (const directoryId of directories) {
    for (const agentName of agents) {
      const text = await attempt(keys, inputBinding(wire.id, agentName, directoryId), wire.input);
      if (text !== null) return text;
    }
  }
  return null;
};

export async function decryptSchedule(keys: Keys, wire: WireSchedule): Promise<ScheduleView> {
  const [title, icon, agent] = await Promise.all([
    attempt(keys, bindings.title({ schedule: wire.id }), wire.title),
    attempt(keys, bindings.icon({ schedule: wire.id }), wire.icon),
    attempt(keys, bindings.agent({ schedule: wire.id }), wire.agent),
  ]);
  return {
    wire,
    title: title ?? UNREADABLE_SCHEDULE,
    icon,
    prompt: await openPrompt(keys, wire, agent),
    agent,
  };
}

const followedTitle = (
  after: NonNullable<WireSchedule['after']>,
  listed: readonly ScheduleView[],
): string | null => {
  const title = listed.find((view) => view.wire.id === after.scheduleId)?.title;
  return title === undefined || title === UNREADABLE_SCHEDULE ? null : title;
};

const afterText = (
  after: NonNullable<WireSchedule['after']>,
  listed: readonly ScheduleView[],
): string => {
  const title = followedTitle(after, listed);
  if (title === null) return 'After another schedule';
  return after.delayMs === 0 ? `After ${title}` : `${spanText(after.delayMs)} after ${title}`;
};

export const followsText = (after: NonNullable<WireSchedule['after']>): string =>
  after.delayMs === 0 ? 'right after this' : `${spanText(after.delayMs)} after this`;

export const followersOf = (id: string, listed: readonly ScheduleView[]): readonly ScheduleView[] =>
  listed.filter((view) => view.wire.after?.scheduleId === id);

export const isUnreadable = (view: ScheduleView): boolean => view.title === UNREADABLE_SCHEDULE;

export const nextRunText = (
  wire: WireSchedule,
  listed: readonly ScheduleView[],
  now: number,
): string | null => {
  if (wire.paused || wire.ended) return null;
  if (wire.after !== null) return `${afterText(wire.after, listed)} ends`;
  return inText(parseTime(wire.nextRunAt) ?? 0, now);
};

export const endTexts = (wire: WireSchedule): readonly string[] => [
  ...(wire.remaining === null
    ? []
    : wire.remaining === 0
      ? ['No runs left']
      : [`${wire.remaining} ${wire.remaining === 1 ? 'run' : 'runs'} left`]),
  ...(wire.until === null ? [] : [`Until ${addedOn(wire.until)}`]),
];

const SAME_MOMENT_MS = 60_000;

const startText = (wire: WireSchedule): string => {
  const start = parseTime(wire.anchorAt);
  const created = parseTime(wire.createdAt);
  return start === null || created === null || Math.abs(start - created) < SAME_MOMENT_MS
    ? ''
    : `, from ${dayTimeText(start)}`;
};

export function repeatText(wire: WireSchedule, listed: readonly ScheduleView[] = []): string {
  if (wire.everyMs !== null) return `Every ${spanText(wire.everyMs)}${startText(wire)}`;
  if (wire.cron !== null) {
    const more = wire.moreCrons?.length ?? 0;
    return `${wire.cron} (${wire.timezone ?? 'UTC'})${more === 0 ? '' : ` and ${more} more`}`;
  }
  return wire.after === null ? 'No repeat' : afterText(wire.after, listed);
}

export type IntervalUnit = 'min' | 'h' | 'd';

export const UNIT_MS: Readonly<Record<IntervalUnit, number>> = {
  min: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

export interface Interval {
  readonly count: number;
  readonly unit: IntervalUnit;
}

export const intervalOf = (everyMs: number): Interval => {
  const unit = (['d', 'h'] as const).find((candidate) => everyMs % UNIT_MS[candidate] === 0);
  return unit === undefined
    ? { count: Math.max(1, Math.round(everyMs / UNIT_MS.min)), unit: 'min' }
    : { count: everyMs / UNIT_MS[unit], unit };
};

export type EndKind = 'never' | 'runs' | 'on';

export interface ScheduleForm {
  readonly every: string;
  readonly unit: IntervalUnit;
  readonly start: string;
  readonly end: EndKind;
  readonly runs: string;
  readonly on: string;
  readonly most: string;
}

const two = (value: number): string => String(value).padStart(2, '0');

const dayField = (date: Date): string =>
  `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;

const timeField = (iso: string): string => {
  const date = new Date(iso);
  return `${dayField(date)}T${two(date.getHours())}:${two(date.getMinutes())}`;
};

/* The server counts the run that is already a task among the runs left it is sent, and not among those it answers. */
const runsLeftOf = (wire: WireSchedule): number | null =>
  wire.remaining === null ? null : wire.remaining + (wire.occurrenceTaskId === null ? 0 : 1);

export const formOf = (wire: WireSchedule): ScheduleForm => {
  const interval = wire.everyMs === null ? null : intervalOf(wire.everyMs);
  const runsLeft = runsLeftOf(wire);
  return {
    every: interval === null ? '' : String(interval.count),
    unit: interval?.unit ?? 'h',
    start: timeField(wire.anchorAt),
    end: runsLeft !== null ? 'runs' : wire.until !== null ? 'on' : 'never',
    runs: runsLeft === null ? '' : String(runsLeft),
    on: wire.until === null ? '' : dayField(new Date(wire.until)),
    most: wire.maxConcurrent === null ? '' : String(wire.maxConcurrent),
  };
};

const wholeNumber = (text: string, max: number): number | null => {
  const value = /^\d+$/.test(text.trim()) ? Number(text.trim()) : 0;
  return value >= 1 && value <= max ? value : null;
};

export interface FormProblems {
  readonly every?: string;
  readonly start?: string;
  readonly runs?: string;
  readonly on?: string;
  readonly most?: string;
}

export const problemsOf = (wire: WireSchedule, form: ScheduleForm): FormProblems => {
  const every = wholeNumber(form.every, MAX_INTERVAL_MS);
  const everyMs = every === null ? 0 : every * UNIT_MS[form.unit];
  return {
    ...(wire.everyMs !== null && (everyMs < MIN_INTERVAL_MS || everyMs > MAX_INTERVAL_MS)
      ? { every: 'Give a whole number, up to 10 years.' }
      : {}),
    ...(wire.after === null && parseTime(form.start) === null ? { start: 'Pick a start.' } : {}),
    ...(form.end === 'runs' && wholeNumber(form.runs, MAX_SCHEDULE_TIMES) === null
      ? { runs: 'Give a whole number of runs.' }
      : {}),
    ...(form.end === 'on' && parseTime(form.on) === null ? { on: 'Pick the last day.' } : {}),
    ...(form.most.trim() !== '' && wholeNumber(form.most, MAX_SCHEDULE_CONCURRENT) === null
      ? { most: `From 1 to ${MAX_SCHEDULE_CONCURRENT}, or empty for no limit.` }
      : {}),
  };
};

const endOfDay = (day: string): string => new Date(`${day}T23:59:59.999`).toISOString();

type TimedSettings = Pick<UiScheduleUpdate, 'repeat' | 'runsLeft' | 'until' | 'maxConcurrent'> & {
  readonly at?: string;
};

export const timedSettings = (wire: WireSchedule, form: ScheduleForm): TimedSettings => {
  const before = formOf(wire);
  const sameEnd = form.end === before.end && form.on === before.on;
  const until = form.end === 'on' ? endOfDay(form.on) : null;
  return {
    repeat: repeatOf(
      wire,
      form.every === before.every && form.unit === before.unit
        ? wire.everyMs
        : Number(form.every) * UNIT_MS[form.unit],
    ),
    ...(wire.after === null && form.start !== before.start
      ? { at: new Date(form.start).toISOString() }
      : {}),
    runsLeft: form.end === 'runs' ? Number(form.runs) : null,
    until: sameEnd ? wire.until : until,
    maxConcurrent: form.most.trim() === '' ? null : Number(form.most),
  };
};

export interface ScheduleEdit {
  readonly title: string;
  readonly icon: string | null | undefined;
  readonly prompt: string;
  readonly priority: Priority;
  readonly model: string | null;
  readonly effort: Effort | null;
  readonly autoDone: boolean;
  readonly projectId: string;
  readonly place: SchedulePlace;
  readonly form: ScheduleForm;
}

export type SchedulePlace = { readonly machine: string; readonly directoryId: string } | null;

export const placeOf = (wire: WireSchedule): SchedulePlace =>
  wire.machine === null || wire.directoryId === null
    ? null
    : { machine: wire.machine, directoryId: wire.directoryId };

const repeatOf = (wire: WireSchedule, everyMs: number | null): UiScheduleUpdate['repeat'] => {
  if (everyMs !== null) return { everyMs };
  if (wire.cron !== null) {
    return {
      cron: wire.cron,
      timezone: wire.timezone ?? 'UTC',
      ...(wire.moreCrons === undefined || wire.moreCrons.length === 0
        ? {}
        : { moreCrons: wire.moreCrons }),
    };
  }
  return { after: wire.after as NonNullable<WireSchedule['after']> };
};

export async function updateRequest(
  keys: Keys,
  view: ScheduleView,
  edit: ScheduleEdit,
): Promise<UiScheduleUpdate> {
  const { wire } = view;
  const [title, icon, input] = await Promise.all([
    seal(keys, bindings.title({ schedule: wire.id }), edit.title),
    edit.icon === undefined
      ? (wire.icon ?? null)
      : edit.icon === null
        ? null
        : seal(keys, bindings.icon({ schedule: wire.id }), edit.icon),
    seal(keys, inputBinding(wire.id, view.agent, edit.place?.directoryId ?? null), edit.prompt),
  ]);
  return {
    id: wire.id,
    title,
    input,
    ...(edit.projectId === wire.projectId ? {} : { projectId: edit.projectId }),
    ...(wire.agent === null || wire.agent === undefined ? {} : { agent: wire.agent }),
    place: edit.place,
    priority: edit.priority,
    model: edit.model,
    effort: edit.effort,
    lane: wire.requestedLane,
    icon,
    labels: wire.labels ?? null,
    autoDone: edit.autoDone,
    ...timedSettings(wire, edit.form),
  };
}
