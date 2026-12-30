import {
  EFFORTS,
  MAX_INTERVAL_MS,
  MAX_SCHEDULE_CONCURRENT,
  MAX_SCHEDULE_CRONS,
  MIN_INTERVAL_MS,
  PRIORITIES,
  agentName,
  laneName,
  type Effort,
  type Priority,
  type UiTaskCreate,
} from '@rumo/contract';
import { bindings, seal, type Keys, type Origin } from '@rumo/sealing';

import {
  CLAUDE_DEFAULT,
  NONE_CHOICE,
  modelLabel,
  type RunDefaults,
} from '../run-defaults/run-defaults-model.js';
import { inputBinding, serializeLabels } from '../tasks/card-model.js';
import { homePath } from '../components/runs-on/home-path.js';
import type { PlaceBlock, RunsOnGroup, RunsOnValue } from '../components/runs-on/index.js';
import type { ListedSkill } from '../components/skill-list/index.js';
import { catalogOf, type Lane } from '../tasks/catalog-model.js';
import { eventTimeText } from '../time/format.js';

export const WHEN_KINDS = ['now', 'backlog', 'later', 'repeating'] as const;
export type WhenKind = (typeof WHEN_KINDS)[number];

export const WHEN_LABELS: Record<WhenKind, string> = {
  now: 'Now',
  later: 'Later',
  repeating: 'Repeating',
  backlog: 'Backlog',
};

export const REPEAT_KINDS = ['interval', 'crons', 'after'] as const;
export type RepeatKind = (typeof REPEAT_KINDS)[number];

export const INTERVAL_UNITS = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as const;
export type IntervalUnit = keyof typeof INTERVAL_UNITS;

export const TITLE_FROM_PROMPT_LENGTH = 80;

export type NewTaskPreset = Readonly<Partial<NewTaskForm>>;

export interface NewTaskForm {
  readonly prompt: string;
  readonly title: string;
  readonly projectId: string;
  readonly icon: string;
  readonly directoryId: string | null;
  readonly machine: string;
  readonly labels: string;
  readonly priority: Priority;
  readonly model: string;
  readonly effort: Effort | '' | typeof NONE_CHOICE;
  readonly lane: string;
  readonly agent: string;
  readonly autoDone: boolean;
  readonly startsFollowUps: boolean;
  readonly when: WhenKind;
  readonly startAt: string;
  readonly repeat: RepeatKind;
  readonly every: string;
  readonly everyUnit: IntervalUnit;
  readonly crons: string;
  readonly timezone: string;
  readonly afterId: string;
  readonly afterDelay: string;
  readonly runs: string;
  readonly atMost: string;
}

export const browserTimezone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
};

export const emptyForm = (timezone: string = browserTimezone()): NewTaskForm => ({
  prompt: '',
  title: '',
  projectId: '',
  icon: '',
  directoryId: null,
  machine: '',
  labels: '',
  priority: 'normal',
  model: '',
  effort: '',
  lane: '',
  agent: '',
  autoDone: false,
  startsFollowUps: false,
  when: 'now',
  startAt: '',
  repeat: 'interval',
  every: '1',
  everyUnit: 'hours',
  crons: '',
  timezone,
  afterId: '',
  afterDelay: '0',
  runs: '',
  atMost: '',
});

const isOneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value);

export function restoreForm(raw: string | null, fallback: NewTaskForm = emptyForm()): NewTaskForm {
  if (raw === null) return fallback;
  let parsed: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return fallback;
    parsed = value as Record<string, unknown>;
  } catch {
    return fallback;
  }
  const text = (key: keyof NewTaskForm): string => {
    const value = parsed[key];
    return typeof value === 'string' ? value : (fallback[key] as string);
  };
  return {
    prompt: text('prompt'),
    title: text('title'),
    projectId: text('projectId'),
    icon: text('icon'),
    directoryId: typeof parsed.directoryId === 'string' ? parsed.directoryId : null,
    machine: text('machine'),
    labels: text('labels'),
    priority: isOneOf(PRIORITIES, parsed.priority) ? parsed.priority : fallback.priority,
    model: text('model'),
    effort: isOneOf(['', NONE_CHOICE, ...EFFORTS] as const, parsed.effort) ? parsed.effort : '',
    lane: text('lane'),
    agent: text('agent'),
    autoDone: parsed.autoDone === true,
    startsFollowUps: parsed.startsFollowUps === true,
    when: isOneOf(WHEN_KINDS, parsed.when) ? parsed.when : fallback.when,
    startAt: text('startAt'),
    repeat: isOneOf(REPEAT_KINDS, parsed.repeat) ? parsed.repeat : fallback.repeat,
    every: text('every'),
    everyUnit: isOneOf(Object.keys(INTERVAL_UNITS) as IntervalUnit[], parsed.everyUnit)
      ? parsed.everyUnit
      : fallback.everyUnit,
    crons: text('crons'),
    timezone: text('timezone'),
    afterId: text('afterId'),
    afterDelay: text('afterDelay'),
    runs: text('runs'),
    atMost: text('atMost'),
  };
}

export function withoutUnresolvedNone(
  form: NewTaskForm,
  applied: RunDefaults | undefined,
): NewTaskForm {
  if (applied === undefined) return form;
  return {
    ...form,
    model: form.model === NONE_CHOICE && applied.model === null ? '' : form.model,
    effort: form.effort === NONE_CHOICE && applied.effort === null ? '' : form.effort,
  };
}

export const isBlankForm = (form: NewTaskForm, fallback: NewTaskForm = emptyForm()): boolean =>
  JSON.stringify(form) === JSON.stringify(fallback);

export const splitLabels = (text: string): string[] =>
  text
    .split(',')
    .map((label) => label.trim())
    .filter((label) => label !== '');

export const titleFromPrompt = (prompt: string): string => {
  const line = prompt.split('\n').find((candidate) => candidate.trim() !== '') ?? '';
  return line.trim().slice(0, TITLE_FROM_PROMPT_LENGTH);
};

const wholeNumber = (text: string): number | null => {
  const trimmed = text.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
};

const localTime = (text: string): string | null => {
  if (text === '') return null;
  const time = new Date(text);
  return Number.isNaN(time.getTime()) ? null : time.toISOString();
};

const LATER_HOUR = 8;

export function defaultLaterStart(now: number): string {
  const start = new Date(now);
  start.setDate(start.getDate() + 1);
  const two = (value: number): string => String(value).padStart(2, '0');
  const day = `${start.getFullYear()}-${two(start.getMonth() + 1)}-${two(start.getDate())}`;
  return `${day}T${two(LATER_HOUR)}:00`;
}

export function withWhen(form: NewTaskForm, when: WhenKind, now: number): Partial<NewTaskForm> {
  const offered = defaultLaterStart(now);
  if (when === 'later') return { when, startAt: form.startAt === '' ? offered : form.startAt };
  return { when, startAt: form.startAt === offered ? '' : form.startAt };
}

export interface FormProblems {
  readonly lane?: string;
  readonly agent?: string;
  readonly startAt?: string;
  readonly every?: string;
  readonly crons?: string;
  readonly timezone?: string;
  readonly afterId?: string;
  readonly afterDelay?: string;
  readonly runs?: string;
  readonly atMost?: string;
}

export type WhenResult =
  | { readonly ok: true; readonly when: UiTaskCreate['when'] }
  | { readonly ok: false; readonly problems: FormProblems };

export const splitCrons = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

export function buildWhen(form: NewTaskForm): WhenResult {
  if (form.when === 'now') return { ok: true, when: 'now' };
  if (form.when === 'backlog') return { ok: true, when: 'backlog' };

  const start = localTime(form.startAt);
  if (form.when === 'later') {
    return start === null
      ? { ok: false, problems: { startAt: 'Pick when the task should start' } }
      : { ok: true, when: { at: start } };
  }

  const problems: { -readonly [K in keyof FormProblems]: FormProblems[K] } = {};
  const times = form.runs.trim() === '' ? null : wholeNumber(form.runs);
  if (form.runs.trim() !== '' && (times === null || times < 1)) {
    problems.runs = 'Runs is a whole number of at least 1';
  }
  const atMost = form.atMost.trim() === '' ? null : wholeNumber(form.atMost);
  if (
    form.atMost.trim() !== '' &&
    (atMost === null || atMost < 1 || atMost > MAX_SCHEDULE_CONCURRENT)
  ) {
    problems.atMost = `At most is between 1 and ${MAX_SCHEDULE_CONCURRENT}`;
  }
  if (form.repeat !== 'after' && form.startAt !== '' && start === null) {
    problems.startAt = 'The start time is not valid';
  }
  const common = {
    ...(times === null ? {} : { times }),
    ...(atMost === null ? {} : { maxConcurrent: atMost }),
  };

  if (form.repeat === 'interval') {
    const count = wholeNumber(form.every);
    const every = count === null ? null : count * INTERVAL_UNITS[form.everyUnit];
    if (every === null || every < MIN_INTERVAL_MS || every > MAX_INTERVAL_MS) {
      problems.every = 'The interval is at least one minute and at most ten years';
    }
    if (Object.keys(problems).length > 0 || every === null) return { ok: false, problems };
    return {
      ok: true,
      when: { every, ...(start === null ? {} : { at: start }), ...common },
    };
  }

  if (form.repeat === 'crons') {
    const [first, ...more] = splitCrons(form.crons);
    if (first === undefined) problems.crons = 'Write at least one cron expression';
    if (more.length + 1 > MAX_SCHEDULE_CRONS) {
      problems.crons = `At most ${MAX_SCHEDULE_CRONS} crons`;
    }
    if (form.timezone.trim() === '') problems.timezone = 'Write a timezone';
    if (Object.keys(problems).length > 0 || first === undefined) return { ok: false, problems };
    return {
      ok: true,
      when: {
        cron: first,
        timezone: form.timezone.trim(),
        ...(more.length === 0 ? {} : { moreCrons: more }),
        ...(start === null ? {} : { at: start }),
        ...common,
      },
    };
  }

  if (form.afterId === '') problems.afterId = 'Pick the schedule to run after';
  const delay = form.afterDelay.trim() === '' ? 0 : wholeNumber(form.afterDelay);
  if (delay === null) problems.afterDelay = 'The delay is a whole number of minutes';
  if (Object.keys(problems).length > 0 || delay === null) return { ok: false, problems };
  return {
    ok: true,
    when: { after: { scheduleId: form.afterId, delayMs: delay * 60_000 }, ...common },
  };
}

const STARTS_NEXT = 'The next free worker starts it.';
const ALSO_WAITS = 'It also waits for another task.';

export function whenSentence(form: NewTaskForm, waitsFor: number, now: number): string | null {
  const start = localTime(form.startAt);
  const at = start === null ? null : eventTimeText(Date.parse(start), now);
  const waits = waitsFor > 0 ? ` ${ALSO_WAITS}` : '';
  switch (form.when) {
    case 'now':
      return `${STARTS_NEXT}${waits}`;
    case 'backlog':
      return 'Parked. No worker takes it until you move it to Todo.';
    case 'later':
      return at === null ? null : `Goes to Todo and starts ${at}.${waits}`;
    case 'repeating':
      return `Creates a schedule.${firstTaskSentence(form.repeat, at)}`;
  }
}

function firstTaskSentence(repeat: RepeatKind, at: string | null): string {
  if (repeat === 'after') return ' Its first task starts after the schedule you pick.';
  if (at === null) return '';
  return repeat === 'crons'
    ? ` Its first task starts at the first cron time from ${at}.`
    : ` Its first task starts ${at}.`;
}

const BLOCK_REASONS: Record<PlaceBlock, (project: string) => string> = {
  'no-machine': () => 'Add a machine first.',
  'no-directory': (project) => `${project} has no directory yet.`,
  'any-refused': () => 'No machine can take it.',
  'any-untakeable': () => 'Pick a directory.',
};

export function createReason(
  form: NewTaskForm,
  problems: FormProblems,
  place: {
    readonly block: PlaceBlock | null;
    readonly holderOffline: boolean;
    readonly project: string;
  },
): string | null {
  if (form.prompt.trim() === '') return 'Write the prompt.';
  if (place.block !== null) return BLOCK_REASONS[place.block](place.project);
  if (place.holderOffline) return `No connected machine has a folder for ${place.project}.`;
  if (form.when === 'later' && problems.startAt !== undefined) return problems.startAt;
  if (problems.lane !== undefined || problems.agent !== undefined) return 'Check More options.';
  return Object.keys(problems).length > 0 ? 'Check Repeating.' : null;
}

export function skillsFor(
  catalogs: ReadonlyMap<string, string | null> | undefined,
  groups: readonly RunsOnGroup[],
  place: RunsOnValue,
): readonly ListedSkill[] {
  const listed = new Map<string, ListedSkill>();
  const inScope = groups.filter(
    (group) => group.refused === undefined && (place === null || group.machine === place.machine),
  );
  for (const { machine, listing } of inScope) {
    const source = catalogs?.get(machine);
    if (source == null) continue;
    const paths = (listing.status === 'ready' ? listing.directories : [])
      .filter((directory) => place === null || directory.id === place.directoryId)
      .map((directory) => directory.path);
    for (const { directory, skills } of catalogOf(source)?.skillGroups ?? []) {
      if (directory !== null && !paths.includes(directory)) continue;
      const from = directory === null ? machine : homePath(directory);
      for (const skill of skills) {
        if (!listed.has(skill.name)) listed.set(skill.name, { ...skill, from });
      }
    }
  }
  return [...listed.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const timezoneChoices = (current: string): readonly string[] => [
  ...new Set([current, 'UTC', ...Intl.supportedValuesOf('timeZone')].filter((zone) => zone !== '')),
];

export function formProblems(form: NewTaskForm): FormProblems {
  const problems: { -readonly [K in keyof FormProblems]: FormProblems[K] } = {};
  if (form.lane !== '' && !laneName.safeParse(form.lane).success) {
    problems.lane = 'Letters, digits, dot, dash and underscore; up to 64 characters';
  }
  if (form.agent !== '' && !agentName.safeParse(form.agent).success) {
    problems.agent = 'Lowercase letters, digits and dashes; up to 32 characters';
  }
  const when = buildWhen(form);
  return when.ok ? problems : { ...problems, ...when.problems };
}

export async function buildCreate(
  keys: Keys,
  form: NewTaskForm,
  id: string,
): Promise<UiTaskCreate> {
  const when = buildWhen(form);
  if (!when.ok) throw new Error('The When options are not valid.');
  const agent = form.agent.trim() === '' ? null : form.agent.trim();
  const place =
    form.directoryId === null || form.directoryId === '' || form.machine === ''
      ? null
      : { machine: form.machine, directoryId: form.directoryId };
  const directoryId = place?.directoryId ?? null;
  const title = form.title.trim() === '' ? titleFromPrompt(form.prompt) : form.title.trim();
  const origin: Origin = form.when === 'repeating' ? { schedule: id } : { task: id };
  const icon = form.icon.trim();
  const labels = splitLabels(form.labels);
  return {
    id,
    title: await seal(keys, bindings.title(origin), title),
    input: await seal(
      keys,
      inputBinding(origin, 'user', { forkOf: null, agent, directoryId }),
      form.prompt,
    ),
    priority: form.priority,
    ...(form.model === '' ? {} : { model: form.model === NONE_CHOICE ? null : form.model }),
    ...(form.effort === '' ? {} : { effort: form.effort === NONE_CHOICE ? null : form.effort }),
    ...(form.lane.trim() === '' ? {} : { lane: form.lane.trim() }),
    ...(form.autoDone ? { autoDone: true } : {}),
    ...(form.startsFollowUps ? { startsFollowUps: true } : {}),
    ...(form.projectId === '' ? {} : { projectId: form.projectId }),
    when: when.when,
    ...(place === null ? {} : { place }),
    ...(agent === null ? {} : { agent: await seal(keys, bindings.agent(origin), agent) }),
    ...(icon === '' ? {} : { icon: await seal(keys, bindings.icon(origin), icon) }),
    ...(labels.length === 0
      ? {}
      : { labels: await seal(keys, bindings.labels(origin), serializeLabels(labels)) }),
  };
}

export interface ChoiceOption {
  readonly value: string;
  readonly label: string;
}

const byName = (a: string, b: string): number => a.localeCompare(b);

const withExtra = (
  options: readonly ChoiceOption[],
  current: string,
  suffix: string,
): readonly ChoiceOption[] =>
  current === '' || options.some((option) => option.value === current)
    ? options
    : [...options, { value: current, label: `${current} (${suffix})` }];

export function laneOptions(
  lanesByMachine: ReadonlyMap<string, readonly Lane[]> | undefined,
  pinned: string | null,
  current: string,
): readonly ChoiceOption[] | null {
  if (lanesByMachine === undefined) return null;
  const inScope =
    pinned === null ? [...lanesByMachine.values()].flat() : (lanesByMachine.get(pinned) ?? []);
  const names = [...new Set(inScope.map((lane) => lane.name))].sort(byName);
  if (names.length === 0) return null;
  const pinnedDefault = pinned === null ? undefined : inScope.find((lane) => lane.default)?.name;
  const first: ChoiceOption = {
    value: '',
    label: pinnedDefault === undefined ? 'Default' : `Default (${pinnedDefault})`,
  };
  return withExtra(
    [first, ...names.map((name) => ({ value: name, label: name }))],
    current,
    'not reported',
  );
}

export function agentOptions(
  agents: readonly string[] | undefined,
  current: string,
): readonly ChoiceOption[] | null {
  if (agents === undefined || agents.length === 0) return null;
  const names = [...new Set(agents)].sort(byName);
  return withExtra(
    [{ value: '', label: 'Default agent' }, ...names.map((name) => ({ value: name, label: name }))],
    current,
    'not shared',
  );
}

export const MORE_OPTIONS_DEFAULTS = 'Model, effort, agent, lane and auto-done at their defaults';

type MoreOptionsFields = Pick<
  NewTaskForm,
  'model' | 'effort' | 'agent' | 'lane' | 'autoDone' | 'startsFollowUps'
>;

export function chosenEpic(
  epics: readonly { readonly id: string; readonly projectId: string }[],
  projectId: string,
  picked: string | null,
  filtered: string | null,
): string {
  const current = picked ?? filtered;
  return current !== null &&
    epics.some((epic) => epic.id === current && epic.projectId === projectId)
    ? current
    : '';
}

const chosenText = (value: string, field: string, text: (value: string) => string) => {
  if (value === '') return null;
  return value === NONE_CHOICE ? `${CLAUDE_DEFAULT} ${field}` : text(value);
};

export function moreOptionsSummary(form: MoreOptionsFields, waitsFor = 0): string {
  const parts = [
    waitsFor > 0 ? `waits for ${waitsFor}` : null,
    chosenText(form.model, 'model', modelLabel),
    chosenText(form.effort, 'effort', (effort) => `${effort} effort`),
    form.agent === '' ? null : `Agent ${form.agent}`,
    form.lane === '' ? null : `Lane ${form.lane}`,
    form.autoDone ? 'Auto-done' : null,
    form.startsFollowUps ? 'Starts follow-ups' : null,
  ].filter((part) => part !== null);
  return parts.join(' · ');
}

export const moreOptionsOpen = (form: MoreOptionsFields, problems: FormProblems): boolean =>
  form.model !== '' ||
  form.effort !== '' ||
  form.agent !== '' ||
  form.lane !== '' ||
  form.autoDone ||
  form.startsFollowUps ||
  problems.lane !== undefined ||
  problems.agent !== undefined;
