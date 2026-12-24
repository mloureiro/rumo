import type { ReactNode } from 'react';

import { isPinned, type OfflineMachine } from '../../../components/machines/index.js';
import { agoText, parseTime } from '../../../time/format.js';
import { fullTime, startNotice, untilText } from '../action-model.js';
import { unmetOf, type TaskView } from '../task-model.js';
import type { ComposerState } from './composer-layout.js';

const TODO_STATES: readonly ComposerState[] = [
  'todo',
  'todoResuming',
  'todoDelayed',
  'todoBlocked',
  'todoBlockedDelayed',
];

export function StatusLine(props: {
  readonly view: TaskView;
  readonly state: ComposerState;
  readonly offline: OfflineMachine | null;
  readonly now: number;
}): ReactNode {
  const { view, state, offline, now } = props;
  const { task } = view;
  const notBefore = parseTime(task.notBefore);
  const delayedUntil = notBefore !== null && notBefore > now ? notBefore : null;
  const waitsForTask = unmetOf(view).length > 0;
  const waitsOnly = waitsForTask && delayedUntil === null && !task.paused;
  const queued =
    TODO_STATES.includes(state) && !waitsOnly && startNotice(view, now, offline) === null;
  const slot = delayedUntil === null && !task.paused && task.held === true;

  if (queued && slot) {
    return (
      <p className="rumo-task-line">
        Waits for a slot: its schedule runs at its limit of cards at once.
      </p>
    );
  }
  if (queued) {
    return (
      <p className="rumo-task-line">
        {delayedUntil !== null ? (
          <>
            Delayed until <span title={fullTime(delayedUntil)}>{untilText(delayedUntil, now)}</span>
            .
          </>
        ) : task.paused ? (
          'Paused to free its slot.'
        ) : (
          'Queued.'
        )}{' '}
        {waitsForTask
          ? 'It also waits for another task.'
          : offline !== null
            ? `${task.machine} is offline, last seen ${offline.lastSeenAt === null ? 'never' : agoText(offline.lastSeenAt, now)}. The task waits for it.`
            : task.next === 'resume'
              ? `The next run resumes the agent's session${task.machine === null ? '' : ` on ${task.machine}`}.`
              : isPinned(task)
                ? `${task.machine} starts it.`
                : 'The next free worker starts it.'}
      </p>
    );
  }
  if (state === 'waiting') {
    const wakeAt = parseTime(task.wakeAt);
    return (
      <p className="rumo-task-line">
        {task.waitCheck ? 'Waiting for a check to pass' : 'Waiting'}
        {wakeAt === null ? null : (
          <>
            , until <span title={fullTime(wakeAt)}>{untilText(wakeAt, now)}</span>
          </>
        )}
        . Its slot is free. Send &amp; continue ends the wait with your reply.
      </p>
    );
  }
  return null;
}
