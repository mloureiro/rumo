import { Button, Menu } from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import {
  Alarm,
  ArrowUUpLeft,
  ChatText,
  Check,
  CheckCircle,
  Circle,
  DotsThree,
  PaperPlaneRight,
  Play,
  Sparkle,
  Stop,
  X,
} from '../../components/icons.js';
import { TakeBack, usePhone } from '../../components/index.js';
import { isPinned, type OfflineMachine } from '../../components/machines/index.js';
import { SAVED_MS } from '../../components/save-marks.js';
import { useDraft, useDraftStore } from '../../drafts/index.js';
import { BoardAlert } from '../board/index.js';
import { useNow } from '../../time/clock.js';
import { agoText, parseTime } from '../../time/format.js';
import {
  canTakeBack,
  currentSuggestion,
  fullTime,
  isProposal,
  openQuestionOf,
  panelKind,
  panelLayout,
  startNotice,
  untilText,
  type PanelActionId,
} from './action-model.js';
import type { Skill } from '../../tasks/catalog-model.js';
import { answerDraftName } from './compose.js';
import { PanelBody, PanelFoot, PinnedPanel } from './PinnedPanel.js';
import { QuestionForm } from './QuestionForm.js';
import { ReplyBox } from './ReplyBox.js';
import { SendHint } from './submit-key.js';
import type { TaskActions } from './task-data.js';
import { unmetOf, type TaskView } from './task-model.js';

const ICON = 'var(--rumo-icon-md)';

const PLACEHOLDERS = {
  running:
    'Message the running agent. It gets it at its next tool call, without being interrupted.',
  backlog: 'Add to the thread',
  todo: 'Add to the thread before it starts',
  reply: 'Steer the agent: a follow-up, a correction, a new instruction…',
} as const;

interface ActionSpec {
  readonly label: string;
  readonly icon: ReactNode;
  readonly disabled: boolean;
  readonly run: () => void;
}

const glyph = (Icon: typeof Stop): ReactNode => (
  <Icon size={ICON} weight="bold" aria-hidden="true" />
);

function MoreMenu(props: {
  readonly specs: readonly (readonly [PanelActionId, ActionSpec])[];
  readonly phone: boolean;
}): ReactNode {
  return (
    <Menu position="top-start" withinPortal>
      <Menu.Target>
        {props.phone ? (
          <Button variant="default" className="rumo-task-more-icon" aria-label="More">
            <DotsThree size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
          </Button>
        ) : (
          <Button variant="subtle" color="var(--rumo-accent-text)" leftSection={glyph(DotsThree)}>
            More
          </Button>
        )}
      </Menu.Target>
      <Menu.Dropdown>
        {props.specs.map(([id, spec]) => (
          <Menu.Item key={id} leftSection={spec.icon} disabled={spec.disabled} onClick={spec.run}>
            {spec.label}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

export function ActionPanel(props: {
  readonly view: TaskView;
  readonly actions: TaskActions;
  readonly skills: readonly Skill[];
  readonly offline: OfflineMachine | null;
  readonly onStartProposal: () => void;
}): ReactNode {
  const { view, actions, skills, offline } = props;
  const { task } = view;
  const now = useNow(10_000);
  const phone = usePhone();
  const [message, setMessage] = useDraft(`reply:${task.id}`);
  const drafts = useDraftStore();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [replyFocused, setReplyFocused] = useState(false);
  const [handover, setHandover] = useState<{ text: string; focus: boolean } | null>(null);
  const question = openQuestionOf(view);
  const kind = panelKind(task);
  const proposal = isProposal(task);
  const hasText = message.trim() !== '';
  const written = useRef(message);
  written.current = message;

  if (question !== null && message !== '') {
    setHandover({ text: message, focus: replyFocused });
    setMessage('');
  } else if (question === null && handover !== null) {
    setHandover(null);
  }

  const questionOpen = question !== null;
  useEffect(() => {
    if (!sent || questionOpen) return undefined;
    const timer = setTimeout(() => setSent(false), SAVED_MS);
    return () => clearTimeout(timer);
  }, [sent, questionOpen]);

  const run = async (
    call: (text: string) => Promise<boolean>,
    sendsText = false,
  ): Promise<void> => {
    const text = written.current;
    if (sendsText && text.trim() === '') {
      actions.dismissFailure();
      return;
    }
    setBusy(true);
    try {
      const done = await call(text);
      if (!done) actions.offerRetry(() => void run(call, sendsText));
      else if (sendsText && written.current === text) setMessage('');
    } finally {
      setBusy(false);
    }
  };

  if (question !== null) {
    return (
      <PinnedPanel label="Task actions">
        {question.questions === null ? (
          <>
            <PanelBody>
              <BoardAlert tone="danger" title="The question cannot be read">
                The agent asked something this browser cannot read. Dismissing it drops the question
                without an answer.
              </BoardAlert>
            </PanelBody>
            <PanelFoot>
              <div className="rumo-task-actions">
                <div className="rumo-task-actions-end">
                  <Button
                    variant="filled"
                    className="rumo-task-primary"
                    disabled={busy}
                    leftSection={glyph(X)}
                    onClick={() => void run(() => actions.dismiss(question.noteId))}
                  >
                    Dismiss
                  </Button>
                </div>
              </div>
            </PanelFoot>
          </>
        ) : (
          <QuestionForm
            key={question.noteId}
            noteId={question.noteId}
            questions={question.questions}
            source={question.source}
            handover={handover?.text ?? ''}
            focusNote={handover?.focus ?? false}
            busy={busy}
            draftName={answerDraftName(task.id, question.noteId)}
            onSubmit={(read) =>
              void run(async () => {
                const answer = read();
                if (answer === null) {
                  actions.dismissFailure();
                  return true;
                }
                const delivered = await actions.answer(
                  question.noteId,
                  answer.questions,
                  answer.answers,
                  answer.note,
                );
                if (delivered) {
                  drafts?.clear(answerDraftName(task.id, question.noteId));
                  setSent(true);
                }
                return delivered;
              })
            }
            onDismiss={() => void run(() => actions.dismiss(question.noteId))}
          />
        )}
      </PinnedPanel>
    );
  }

  const notBefore = parseTime(task.notBefore);
  const delayedUntil = kind === 'todo' && notBefore !== null && notBefore > now ? notBefore : null;
  const waitsForTask = unmetOf(view).length > 0;
  const quiet = canTakeBack(task, now);
  const suggestion = kind === 'reply' ? currentSuggestion(view) : null;
  const layout = panelLayout({ task, delayed: delayedUntil !== null, phone });
  const noticed = startNotice(view, now, offline) !== null;

  const primary = (): void => {
    if (!hasText || busy) return;
    if (kind === 'running') void run((text) => actions.send(text), true);
    else if (kind === 'reply' && !proposal) void run((text) => actions.reply(text, true), true);
    else void run((text) => actions.reply(text, false), true);
  };

  const specs: Readonly<Record<PanelActionId, ActionSpec>> = {
    comment: {
      label: 'Comment',
      icon: glyph(ChatText),
      disabled: !hasText || busy,
      run: () => void run((text) => actions.reply(text, false), true),
    },
    send: { label: 'Send', icon: glyph(PaperPlaneRight), disabled: !hasText || busy, run: primary },
    sendAndContinue: {
      label: 'Send & continue',
      icon: glyph(PaperPlaneRight),
      disabled: !hasText || busy,
      run: primary,
    },
    stopAndSend: {
      label: 'Stop & send',
      icon: glyph(Stop),
      disabled: !hasText || busy,
      run: () => void run((text) => actions.stop(text), true),
    },
    stop: {
      label: 'Stop',
      icon: glyph(Stop),
      disabled: busy,
      run: () => void run(() => actions.stop()),
    },
    markDone: {
      label: 'Mark done',
      icon: glyph(CheckCircle),
      disabled: task.status === 'done' || busy,
      run: () => void run(actions.done),
    },
    moveToTodo: {
      label: 'Move to Todo',
      icon: glyph(Circle),
      disabled: busy,
      run: () => void run(() => actions.move('todo')),
    },
    runNow: {
      label: 'Run now',
      icon: glyph(Play),
      disabled: busy,
      run: () => void run(actions.runNow),
    },
    wakeNow: {
      label: 'Wake now',
      icon: glyph(Alarm),
      disabled: busy,
      run: () => void run(actions.wakeNow),
    },
    start: { label: 'Start', icon: glyph(Play), disabled: busy, run: props.onStartProposal },
    discard: {
      label: 'Discard',
      icon: glyph(X),
      disabled: busy,
      run: () => void run(() => actions.setClosed(true)),
    },
    reopen: {
      label: 'Reopen',
      icon: glyph(ArrowUUpLeft),
      disabled: busy,
      run: () => void run(() => actions.setClosed(false)),
    },
  };

  const lastActive = parseTime(task.lastActiveAt);
  const wakeAt = parseTime(task.wakeAt);
  const moreSpecs = layout.more.map((id) => [id, specs[id]] as const);
  const lastId = layout.end.at(-1);

  const line = (): ReactNode => {
    if (proposal) {
      return (
        <div className="rumo-task-proposal">
          <Sparkle size={ICON} weight="fill" aria-hidden="true" />
          <p>
            <strong>Proposed by an agent</strong> Nothing runs until you start it, which shows you
            its whole prompt first.
          </p>
        </div>
      );
    }
    if (kind === 'running') {
      return (
        <div className="rumo-task-line">
          <p>
            Running{task.machine === null ? '' : ` on ${task.machine}`}
            {lastActive === null ? '' : `, last active ${agoText(lastActive, now)}`}. It reports
            back here when it is done or has a question.
          </p>
          {quiet ? (
            <TakeBack
              size="compact-sm"
              machine={task.machine}
              onConfirm={() => void run(actions.takeBack)}
            />
          ) : null}
        </div>
      );
    }
    if (kind === 'backlog') {
      return (
        <p className="rumo-task-line">Parked. No worker takes it until you move it to Todo.</p>
      );
    }
    const waitsOnly = waitsForTask && delayedUntil === null && !task.paused;
    if (kind === 'todo' && !waitsOnly && !noticed) {
      return (
        <p className="rumo-task-line">
          {delayedUntil !== null ? (
            <>
              Delayed until{' '}
              <span title={fullTime(delayedUntil)}>{untilText(delayedUntil, now)}</span>.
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
    if (task.status === 'waiting') {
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
  };

  const button = (id: PanelActionId): ReactNode => {
    const spec = specs[id];
    const tone =
      id === 'discard'
        ? ({ variant: 'subtle', color: 'var(--rumo-danger)' } as const)
        : id === lastId
          ? ({ variant: 'filled', className: 'rumo-task-primary' } as const)
          : id === 'comment'
            ? ({ variant: 'subtle', color: 'var(--rumo-accent-text)' } as const)
            : ({ variant: 'default' } as const);
    return (
      <Button
        key={id}
        {...tone}
        leftSection={spec.icon}
        disabled={spec.disabled}
        onClick={spec.run}
      >
        {spec.label}
      </Button>
    );
  };

  const sentLine = sent ? (
    <p className="rumo-task-sent" role="status">
      <Check size={ICON} weight="bold" aria-hidden="true" />
      Answer sent.
    </p>
  ) : null;

  const actionsRow = (
    <div className="rumo-task-actions">
      <div className="rumo-task-actions-start">
        {layout.start.map(button)}
        {moreSpecs.length > 0 ? <MoreMenu specs={moreSpecs} phone={phone} /> : null}
        {layout.hint ? <SendHint /> : null}
      </div>
      <div className="rumo-task-actions-end">{layout.end.map(button)}</div>
    </div>
  );

  if (kind === 'closed') {
    return (
      <PinnedPanel label="Task actions">
        <PanelFoot>
          {sentLine}
          {actionsRow}
        </PanelFoot>
      </PinnedPanel>
    );
  }

  return (
    <PinnedPanel label="Task actions">
      <PanelBody>
        {line()}
        <div onFocus={() => setReplyFocused(true)} onBlur={() => setReplyFocused(false)}>
          <ReplyBox
            value={message}
            onChange={setMessage}
            onSubmit={primary}
            placeholder={PLACEHOLDERS[kind]}
            suggestion={suggestion}
            skills={skills}
            minRows={kind === 'reply' ? 3 : 2}
          />
        </div>
      </PanelBody>
      <PanelFoot>
        {sentLine}
        {actionsRow}
      </PanelFoot>
    </PinnedPanel>
  );
}
