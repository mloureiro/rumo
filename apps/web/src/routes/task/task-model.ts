import type { PrState, UiTask, UiTaskDetail, UiThreadNote } from '@rumo/contract';
import { bindings, type Keys } from '@rumo/sealing';

import type { BadgeStatus } from '../../components/badge-maps.js';
import {
  attempt,
  attemptTaskField,
  openPrompt,
  parseLabels,
  publishedWatches,
  UNREADABLE_TITLE,
  type Blocker,
  type InputShape,
  type OpenedPrompt,
} from '../../tasks/card-model.js';

export interface TaskPr {
  readonly id: string;
  readonly label: string;
  readonly url: string | null;
  readonly state: PrState | null;
}

export interface TaskWatch {
  readonly id: string | null;
  readonly text: string;
  readonly stopping: boolean;
}

export interface ThreadEntry {
  readonly note: UiThreadNote;
  readonly body: string | null;
  readonly questions: string | null;
  readonly answers: string | null;
  readonly suggestion: string | null;
}

export const UNREADABLE_LABELS = 'The labels could not be read.';
export const UNREADABLE_PR = 'Unreadable pull request';
export const UNREADABLE_PROMPT = 'The prompt of this task cannot be read.';

export interface RelatedTask extends Pick<
  UiTask,
  'id' | 'status' | 'proposed' | 'createdBy' | 'closed'
> {
  readonly title: string;
  readonly icon: string | null;
  readonly state: string | null;
}

export interface Dependency {
  readonly id: string;
  readonly title: string;
  readonly icon: string | null;
  readonly state: string | null;
  readonly status: BadgeStatus;
  readonly met: boolean;
}

export const unmetOf = (view: Pick<TaskView, 'dependencies'>): Blocker[] =>
  view.dependencies
    .filter((dependency) => !dependency.met)
    .map(({ id, title, status }) => ({ id, title, status }));

export interface TaskView {
  readonly task: UiTask;
  readonly title: string;
  readonly icon: string | null;
  readonly epicId: string | null;
  readonly agent: string | null;
  readonly labels: readonly string[];
  readonly prompt: string | null;
  readonly promptShape: InputShape | null;
  readonly parentTask: UiTask | null;
  readonly parentPrompt: OpenedPrompt | null;
  readonly legacyDirectory: string | null;
  readonly prs: readonly TaskPr[];
  readonly watches: readonly TaskWatch[];
  readonly thread: readonly ThreadEntry[];
  readonly followUps: readonly RelatedTask[];
  readonly startsFollowUps: boolean | undefined;
  readonly parent: RelatedTask | null;
  readonly dependencies: readonly Dependency[];
  readonly alerts: readonly string[];
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const text = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

export function describeValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  if (Array.isArray(value))
    return value
      .map(describeValue)
      .filter((line) => line !== '')
      .join('\n');
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([key, entry]) => `${key}: ${describeValue(entry)}`)
      .join('\n');
  }
  return String(value);
}

const parseJson = (source: string): unknown => {
  try {
    return JSON.parse(source) as unknown;
  } catch {
    return undefined;
  }
};

const httpUrl = (value: string | null): string | null =>
  value !== null && /^https?:\/\//i.test(value.trim()) ? value.trim() : null;

const GITHUB_PR_URL =
  /^https?:\/\/(?:www\.)?github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)(?:[/?#]\S*)?$/i;

export function prLabelOf(url: string): string {
  const match = GITHUB_PR_URL.exec(url.trim());
  return match === null ? url : `${match[1]}#${match[2]}`;
}

export function parsePr(source: string): { label: string; url: string | null } {
  const parsed = parseJson(source);
  if (typeof parsed === 'object' && parsed !== null) {
    const body = record(parsed);
    const given = text(body.url) ?? text(body.link);
    const label =
      text(body.title) ?? text(body.label) ?? (given === null ? source : prLabelOf(given));
    return { label, url: httpUrl(given) };
  }
  const trimmed = source.trim();
  return { label: prLabelOf(trimmed), url: httpUrl(trimmed) };
}

const AGENT_NAMED_KINDS: readonly unknown[] = ['command', 'stream', 'timer'];

function watchText({ name, kind, label }: Record<string, unknown>): string {
  const given = text(name);
  const described = text(label);
  if (given === null || described === null) return described ?? given ?? 'Unreadable watch';
  return AGENT_NAMED_KINDS.includes(kind) && given !== described
    ? `${given} · ${described}`
    : described;
}

export function parseWatches(
  source: string,
): readonly { id: string | null; text: string }[] | null {
  const published = publishedWatches(source);
  if (published === null) return null;
  return published.map((entry) => {
    const watch = record(entry);
    return { id: text(watch.id), text: watchText(watch) };
  });
}

async function relatedOf(keys: Keys, task: UiTask): Promise<RelatedTask> {
  const [title, icon] = await Promise.all([
    attemptTaskField(keys, 'title', task, task.title),
    attemptTaskField(keys, 'icon', task, task.icon),
  ]);
  const { id, status, proposed, createdBy, closed } = task;
  return {
    id,
    status,
    proposed,
    createdBy,
    closed,
    title: title ?? UNREADABLE_TITLE,
    icon: icon === null || icon === '' ? null : icon,
    state: stateOf(task),
  };
}

function stateOf(task: UiTask): string | null {
  if (task.closed) return null;
  if (task.openQuestion) return 'Question';
  if (task.status === 'running' && task.stopRequested === true) return 'Stopping';
  if (task.proposed) return 'Proposed';
  return null;
}

async function dependencyOf(keys: Keys, task: UiTask): Promise<Dependency> {
  const { title, icon, state } = await relatedOf(keys, task);
  const met = task.status === 'done';
  return {
    id: task.id,
    title,
    icon,
    state,
    status: !met && task.closed ? 'closed' : task.status,
    met,
  };
}

async function bodyOf(
  keys: Keys,
  taskId: string,
  author: Exclude<UiThreadNote['author'], 'server'>,
  note: UiThreadNote,
): Promise<string | null> {
  const openedAs = (kind: UiThreadNote['kind']) =>
    attempt(keys, bindings.note({ field: 'note.body', taskId, author, kind }), note.body);
  const body = await openedAs(note.kind);
  // Edit prompt in the browser used to seal the old text of a user event as a comment.
  if (body === null && author === 'user' && note.kind === 'event') return openedAs('comment');
  return body;
}

async function entryOf(keys: Keys, taskId: string, note: UiThreadNote): Promise<ThreadEntry> {
  if (note.author === 'server') {
    return { note, body: note.body, questions: null, answers: null, suggestion: null };
  }
  const binding = (field: 'note.questions' | 'note.answers' | 'note.suggestion') =>
    bindings.note({ field, taskId, author: note.author, kind: note.kind });
  const [body, questions, answers, suggestion] = await Promise.all([
    bodyOf(keys, taskId, note.author, note),
    attempt(keys, binding('note.questions'), note.questions),
    attempt(keys, binding('note.answers'), note.answers),
    attempt(keys, binding('note.suggestion'), note.suggestion),
  ]);
  return { note, body, questions, answers, suggestion };
}

async function openLegacyDirectory(keys: Keys, task: UiTask): Promise<string | null> {
  const own = await attempt(keys, bindings.workdir({ task: task.id }), task.legacyDirectory);
  if (own !== null || task.scheduleId === null) return own;
  return attempt(keys, bindings.workdir({ schedule: task.scheduleId }), task.legacyDirectory);
}

export async function decryptTask(keys: Keys, detail: UiTaskDetail): Promise<TaskView> {
  const { task } = detail;
  const [
    title,
    icon,
    labels,
    prompt,
    legacyDirectory,
    prTexts,
    watchesText,
    thread,
    followUps,
    parent,
    parentPrompt,
    dependencies,
    agent,
  ] = await Promise.all([
    attemptTaskField(keys, 'title', task, task.title),
    attemptTaskField(keys, 'icon', task, task.icon),
    attemptTaskField(keys, 'labels', task, task.labels),
    openPrompt(keys, task),
    openLegacyDirectory(keys, task),
    Promise.all(task.prs.map((pr) => attempt(keys, bindings.pr(task.id), pr.pr))),
    attempt(keys, bindings.watches(task.id), task.watches),
    Promise.all(detail.thread.map((note) => entryOf(keys, task.id, note))),
    Promise.all(detail.followUps.map((followUp) => relatedOf(keys, followUp))),
    detail.parent === null ? Promise.resolve(null) : relatedOf(keys, detail.parent),
    detail.parent === null ? Promise.resolve(null) : openPrompt(keys, detail.parent),
    Promise.all((detail.waitsFor ?? []).map((blocker) => dependencyOf(keys, blocker))),
    attemptTaskField(keys, 'agent', task, task.agent),
  ]);

  const alerts: string[] = [];
  if (title === null) alerts.push('The title of this task cannot be read.');
  if (task.icon !== null && icon === null) alerts.push('The icon could not be read.');
  if (task.labels !== null && labels === null) alerts.push(UNREADABLE_LABELS);
  if (prompt === null) alerts.push(UNREADABLE_PROMPT);
  if (task.legacyDirectory !== null && legacyDirectory === null) {
    alerts.push('The working directory could not be read.');
  }

  const prs = task.prs.map((pr, index): TaskPr => {
    const source = prTexts[index] ?? null;
    if (source === null) {
      return { id: pr.id, label: UNREADABLE_PR, url: null, state: pr.state };
    }
    return { id: pr.id, ...parsePr(source), state: pr.state };
  });

  let watches: TaskWatch[] = [];
  if (task.watches !== null) {
    const parsed = watchesText === null ? null : parseWatches(watchesText);
    if (parsed === null) alerts.push('The watches could not be read.');
    else {
      watches = parsed.map((watch) => ({
        ...watch,
        stopping: watch.id !== null && task.watchStops.includes(watch.id),
      }));
    }
  }

  return {
    task,
    title: title ?? UNREADABLE_TITLE,
    icon: icon === null || icon === '' ? null : icon,
    epicId: detail.epicId ?? null,
    agent,
    labels: parseLabels(labels),
    prompt: prompt?.text ?? null,
    promptShape: prompt?.shape ?? null,
    parentTask: detail.parent,
    parentPrompt,
    legacyDirectory,
    prs,
    watches,
    thread,
    followUps,
    startsFollowUps: detail.startsFollowUps,
    parent,
    dependencies: [
      ...dependencies.filter((dependency) => !dependency.met),
      ...dependencies.filter((dependency) => dependency.met),
    ],
    alerts,
  };
}
