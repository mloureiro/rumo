import type { UiTask } from '@rumo/contract';

export type ComposerState =
  | 'needsMe'
  | 'done'
  | 'question'
  | 'questionUnreadable'
  | 'running'
  | 'stopping'
  | 'waiting'
  | 'todoResuming'
  | 'todoBlocked'
  | 'todoBlockedDelayed'
  | 'todoDelayed'
  | 'todo'
  | 'backlog'
  | 'proposal'
  | 'closed'
  | 'closedProposal';

export type ComposerActionId =
  | 'comment'
  | 'markDone'
  | 'sendAndContinue'
  | 'dismiss'
  | 'submitAnswer'
  | 'stop'
  | 'stopAndSend'
  | 'takeBack'
  | 'send'
  | 'wakeNow'
  | 'startAnyway'
  | 'runNow'
  | 'moveToTodo'
  | 'discard'
  | 'start'
  | 'reopenAndSend'
  | 'reopen';

interface Row {
  readonly placeholder: string;
  readonly title?: string;
  readonly actions: readonly ComposerActionId[];
  readonly sender: ComposerActionId;
}

const REPLY = 'Steer the agent…';
const LIVE = 'Message the running agent…';
const NOTE = 'Add a note to this task…';

const ANSWERED: Row = {
  placeholder: REPLY,
  actions: ['comment', 'markDone', 'sendAndContinue'],
  sender: 'sendAndContinue',
};

const RUNNING: Row = {
  placeholder: LIVE,
  title: 'It gets it at its next tool call, without being interrupted.',
  actions: ['comment', 'stop', 'stopAndSend', 'takeBack', 'send'],
  sender: 'send',
};

const noted = (...actions: readonly ComposerActionId[]): Row => ({
  placeholder: NOTE,
  actions: ['comment', ...actions],
  sender: 'comment',
});

const ROWS: Readonly<Record<ComposerState, Row>> = {
  needsMe: ANSWERED,
  done: { ...ANSWERED, actions: ['comment', 'sendAndContinue'] },
  question: {
    placeholder: 'Answer in your own words, or add a note…',
    actions: ['dismiss', 'submitAnswer'],
    sender: 'submitAnswer',
  },
  questionUnreadable: { ...ANSWERED, actions: ['comment', 'sendAndContinue'] },
  running: RUNNING,
  stopping: RUNNING,
  waiting: {
    placeholder: REPLY,
    title: 'Its slot is free. Send & continue ends the wait with your reply.',
    actions: ['comment', 'sendAndContinue', 'wakeNow'],
    sender: 'sendAndContinue',
  },
  todoResuming: {
    ...noted(),
    placeholder: 'Add a note. The task resumes with the message already queued.',
  },
  todoBlocked: noted('startAnyway'),
  todoBlockedDelayed: noted('runNow', 'startAnyway'),
  todoDelayed: noted('runNow'),
  todo: noted(),
  backlog: noted('moveToTodo'),
  proposal: noted('discard', 'start'),
  closed: {
    placeholder: 'Write to the agent. Sending reopens the task…',
    actions: ['reopenAndSend', 'reopen'],
    sender: 'reopenAndSend',
  },
  closedProposal: noted('reopen'),
};

const AT_START: readonly ComposerActionId[] = ['discard'];
const NEED_TEXT: readonly ComposerActionId[] = [
  'comment',
  'sendAndContinue',
  'stopAndSend',
  'send',
  'reopenAndSend',
];

export interface ComposerStateInput {
  readonly task: Pick<UiTask, 'status' | 'closed' | 'proposed' | 'next' | 'stopRequested'>;
  readonly question: 'readable' | 'unreadable' | null;
  readonly blocked: boolean;
  readonly delayed: boolean;
}

export function composerState(input: ComposerStateInput): ComposerState {
  const { task, question, blocked, delayed } = input;
  if (question === 'readable') return 'question';
  if (question === 'unreadable' && task.status === 'needs-me') return 'questionUnreadable';
  if (task.closed) return task.proposed ? 'closedProposal' : 'closed';
  if (task.proposed) return 'proposal';
  if (task.status === 'running') return task.stopRequested === true ? 'stopping' : 'running';
  if (task.status === 'waiting') return 'waiting';
  if (task.status === 'todo' && blocked) return delayed ? 'todoBlockedDelayed' : 'todoBlocked';
  if (task.status === 'todo' && delayed) return 'todoDelayed';
  if (task.status === 'todo') return task.next === 'resume' ? 'todoResuming' : 'todo';
  if (task.status === 'backlog') return 'backlog';
  if (task.status === 'done') return 'done';
  return 'needsMe';
}

export interface ComposerLayout {
  readonly placeholder: string;
  readonly title: string | undefined;
  readonly offered: readonly ComposerActionId[];
  readonly start: readonly ComposerActionId[];
  readonly end: readonly ComposerActionId[];
  readonly sender: ComposerActionId;
  readonly primary: ComposerActionId;
}

export function composerLayout(
  state: ComposerState,
  input: { readonly phone: boolean; readonly hasText: boolean; readonly quiet: boolean },
): ComposerLayout {
  const { placeholder, title, actions, sender } = ROWS[state];
  const offered = actions.filter((id) => id !== 'takeBack' || input.quiet);
  const last = offered.filter((id) => !AT_START.includes(id)).at(-1) ?? sender;
  const primary = input.hasText ? sender : last;
  const needing = state === 'stopping' ? NEED_TEXT.filter((id) => id !== 'stopAndSend') : NEED_TEXT;
  const idle = (id: ComposerActionId): boolean =>
    input.phone && !input.hasText && id !== primary && needing.includes(id);
  const shown = offered.filter((id) => !idle(id));
  return {
    placeholder,
    title,
    offered,
    start: shown.filter((id) => AT_START.includes(id)),
    end: shown.filter((id) => !AT_START.includes(id)),
    sender,
    primary,
  };
}
