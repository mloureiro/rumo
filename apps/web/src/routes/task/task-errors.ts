import { failureOf } from '../../tasks/failure.js';
import { parseTime } from '../../time/format.js';
import { parseServerEvent } from './server-event-model.js';
import type { TaskView, ThreadEntry } from './task-model.js';

export interface TaskError {
  readonly source: 'action' | 'run' | 'refresh';
  readonly sentence: string;
  readonly machine: string | null;
  readonly at: number | null;
  readonly detail: string | null;
}

const tellsNothingOfTheRun = ({ note, body }: ThreadEntry): boolean => {
  if (note.author === 'user') return true;
  if (note.author !== 'server' || body === null) return false;
  const event = parseServerEvent(body);
  return (
    event?.type === 'priority' ||
    event?.type === 'follow-up-started' ||
    (event?.type === 'moved' && event.from === 'running')
  );
};

export function runErrorOf(view: TaskView): TaskError | null {
  const last = view.thread.findLast((entry) => !tellsNothingOfTheRun(entry));
  if (view.task.closed || last === undefined) return null;
  const failure = failureOf(last.note, view.task.status, last.body);
  if (failure === null) return null;
  return {
    source: 'run',
    sentence: failure.sentence,
    machine: failure.machine,
    at: parseTime(failure.at),
    detail: failure.full,
  };
}

const plain = (source: TaskError['source'], sentence: string): TaskError => ({
  source,
  sentence,
  machine: null,
  at: null,
  detail: null,
});

export const REFRESH_FAILED =
  'Could not refresh the task. Showing the last version received; retrying.';

export function taskErrors(input: {
  readonly action: string | null;
  readonly run: TaskError | null;
  readonly refreshFailed: boolean;
}): readonly TaskError[] {
  return [
    input.action === null ? null : plain('action', input.action),
    input.run,
    input.refreshFailed ? plain('refresh', REFRESH_FAILED) : null,
  ].filter((error): error is TaskError => error !== null);
}
