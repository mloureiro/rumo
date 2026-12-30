import type { UiTask } from '@rumo/contract';

import { isPinned, type OfflineMachine } from '../../components/machines/index.js';
import { QUIET_AFTER_MS } from '../board/badges.js';
import { offlineSentence, queuedReason } from '../board/card-reason.js';
import { parseTime } from '../../time/format.js';
import { parseQuestions, type Question } from './question-model.js';
import { unmetOf, type TaskView, type ThreadEntry } from './task-model.js';

export type PanelKind = 'closed' | 'running' | 'backlog' | 'todo' | 'reply';

export interface OpenQuestion {
  readonly noteId: string;
  readonly askedAt: string;
  readonly source: string;
  readonly questions: readonly Question[] | null;
}

export interface PolishRewrite {
  readonly target: string;
  readonly title: string;
  readonly prompt: string;
}

export type PolishState =
  | { readonly usable: true; readonly rewrite: PolishRewrite }
  | { readonly usable: false; readonly reason: string };

const APPLIES_IN: readonly string[] = ['backlog', 'needs-me'];

export type PanelTask = Pick<UiTask, 'closed' | 'proposed' | 'status'>;

export const isProposal = (task: PanelTask): boolean => task.proposed;

export function panelKind(task: PanelTask): PanelKind {
  if (task.closed) return 'closed';
  if (task.status === 'running') return 'running';
  if (task.status === 'backlog') return 'backlog';
  if (task.status === 'todo') return 'todo';
  return 'reply';
}

export type MenuActionId = 'markDone' | 'stop' | 'rerun' | 'moveToBacklog' | 'close';

export function taskMenuActions(task: PanelTask, stoppable: boolean): readonly MenuActionId[] {
  const kind = panelKind(task);
  const open = kind !== 'closed' && !isProposal(task);
  if (open && task.status === 'needs-me') return ['markDone', 'rerun', 'moveToBacklog', 'close'];
  if (open && task.status === 'done') return ['rerun', 'moveToBacklog', 'close'];
  if (open && (kind === 'running' || task.status === 'waiting')) return ['stop'];
  if (open && kind === 'todo' && stoppable) return ['stop'];
  return [];
}

export function resumeSentence(
  view: Pick<TaskView, 'task' | 'dependencies'>,
  now: number,
  offline: boolean,
): string | null {
  const { task } = view;
  const notBefore = parseTime(task.notBefore);
  const resumes =
    panelKind(task) === 'todo' &&
    !isProposal(task) &&
    task.next === 'resume' &&
    !task.paused &&
    !offline &&
    (notBefore === null || notBefore <= now) &&
    view.dependencies.every((dependency) => dependency.met);
  return resumes ? 'At the top of Todo: it resumes its session when a machine is free.' : null;
}

export function startNotice(
  view: Pick<TaskView, 'task' | 'dependencies'>,
  now: number,
  offline: OfflineMachine | null,
): string | null {
  const { task } = view;
  const resumes = resumeSentence(view, now, offline !== null);
  const woken =
    panelKind(task) === 'todo' &&
    !isProposal(task) &&
    task.woken &&
    queuedReason({ task, blockers: unmetOf(view) }, { now, offline, usageHoldUntil: null }) ===
      null;
  if (!woken) return resumes;
  const starts = isPinned(task) ? `${task.machine} starts it.` : 'The next free worker starts it.';
  return `Woken. ${resumes ?? starts}`;
}

export function queueNotice(
  view: Pick<TaskView, 'task' | 'dependencies'>,
  now: number,
  offline: OfflineMachine | null,
): string | null {
  const { task } = view;
  const queued = panelKind(task) === 'todo' && !isProposal(task);
  const waits = unmetOf(view).length > 0;
  const notBefore = parseTime(task.notBefore);
  const delayed = notBefore !== null && notBefore > now;
  if (offline?.running === true) return offlineNotice(task, false, offline, now);
  if (!queued || startNotice(view, now, offline) !== null) return null;
  if (task.paused) {
    const named = offlineNotice(task, waits, offline, now);
    if (named !== null && offline?.overPause === true) return `Paused. ${named}`;
    const next = `The next run resumes the agent's session${task.machine === null ? '' : ` on ${task.machine}`}.`;
    const resumes = task.next === 'resume' && !waits && offline === null;
    return ['Paused to free its slot.', resumes ? next : null, named]
      .filter((part) => part !== null)
      .join(' ');
  }
  if (!delayed && !waits && task.held === true) {
    return 'Waits for a slot: its schedule runs at its limit of cards at once.';
  }
  return offlineNotice(task, waits, offline, now);
}

function offlineNotice(
  task: Pick<UiTask, 'machine'>,
  waits: boolean,
  offline: OfflineMachine | null,
  now: number,
): string | null {
  if (waits || offline === null || task.machine === null) return null;
  return offlineSentence(task.machine, offline, now);
}

export function canEditPrompt(view: TaskView): boolean {
  const { task } = view;
  return (
    task.createdBy === 'user' &&
    !task.started &&
    !task.closed &&
    (task.status === 'todo' || task.status === 'backlog') &&
    view.prompt !== null &&
    view.promptShape !== null
  );
}

export function canFork(view: TaskView, features: readonly string[]): boolean {
  return (
    features.includes('forks') &&
    view.task.sessionId !== null &&
    view.promptShape !== null &&
    !isProposal(view.task)
  );
}

export function canTakeBack(task: Pick<UiTask, 'status' | 'lastActiveAt'>, now: number): boolean {
  const last = parseTime(task.lastActiveAt);
  return task.status === 'running' && last !== null && now - last >= QUIET_AFTER_MS;
}

export function openQuestionOf(view: TaskView): OpenQuestion | null {
  if (!view.task.openQuestion || view.task.closed || isProposal(view.task)) return null;
  const asked = view.thread
    .filter((entry) => entry.note.kind === 'question' && entry.note.author !== 'server')
    .at(-1);
  if (asked === undefined) return null;
  const source = asked.questions;
  return {
    noteId: asked.note.id,
    askedAt: asked.note.createdAt,
    source: source ?? '',
    questions: source === null ? null : parseQuestions(source),
  };
}

export function currentSuggestion(view: TaskView): string | null {
  if (view.task.status !== 'needs-me' || isProposal(view.task)) return null;
  const at = view.thread.findLastIndex(
    (entry) => entry.note.author === 'agent' && entry.note.kind === 'comment',
  );
  const suggestion = view.thread[at]?.suggestion ?? null;
  if (suggestion === null || suggestion.trim() === '') return null;
  const moved = view.thread.slice(at + 1).some((entry) => entry.note.author === 'user');
  return moved ? null : suggestion;
}

export function parsePolish(body: string | null): PolishRewrite | null {
  if (body === null) return null;
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed === null || typeof parsed !== 'object') return null;
    const { target, title, prompt } = parsed as Record<string, unknown>;
    if (
      typeof target !== 'string' ||
      typeof title !== 'string' ||
      typeof prompt !== 'string' ||
      title.trim() === '' ||
      prompt.trim() === ''
    ) {
      return null;
    }
    return { target, title, prompt };
  } catch {
    return null;
  }
}

export function polishState(view: TaskView, entry: ThreadEntry): PolishState {
  const rewrite = parsePolish(entry.body);
  if (entry.note.author !== 'agent' || rewrite === null) {
    return { usable: false, reason: 'This is not a polished prompt this browser understands.' };
  }
  const parent = view.parentTask;
  if (parent === null || view.parentPrompt === null) {
    return { usable: false, reason: 'This task has no readable parent to apply it to.' };
  }
  if (rewrite.target !== parent.id) {
    return {
      usable: false,
      reason: `It is for task ${rewrite.target}, not for this task's parent.`,
    };
  }
  if (parent.closed || !APPLIES_IN.includes(parent.status)) {
    return { usable: false, reason: 'The parent task is no longer in Backlog or Needs me.' };
  }
  if (parent.createdBy !== 'user' || parent.scheduleId !== null) {
    return {
      usable: false,
      reason: 'The parent is not a task you wrote, so a prompt cannot be applied to it.',
    };
  }
  return { usable: true, rewrite };
}

const dayNumber = (at: Date): number =>
  Math.floor(Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / 86_400_000);

export function untilText(target: number, now: number): string {
  const at = new Date(target);
  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const days = dayNumber(at) - dayNumber(new Date(now));
  if (days <= 0) return time;
  if (days === 1) return `tomorrow ${time}`;
  return `${at.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

export const oneLine = (text: string, limit: number): string => {
  const first = text.split(/\r?\n/).find((line) => line.trim() !== '') ?? '';
  const flat = first.replace(/\s+/g, ' ').trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1)}…`;
};
