import { Anchor, Text } from '@mantine/core';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';

import { LinkRulesProvider, Markdown, useCompactShell, usePhone } from '../../components/index.js';
import type { OfflineMachine } from '../../components/machines/index.js';
import { ServerScope, type ServerEntry } from '../../servers/index.js';
import { useListOrigin } from '../../tasks/task-origin.js';
import { useNow } from '../../time/clock.js';
import { openQuestionOf, taskMenuActions } from '../task/action-model.js';
import { Composer } from '../task/composer/index.js';
import { ErrorLine } from '../task/ErrorLine.js';
import { showQuestionCard } from '../task/question-card.js';
import { QuestionCards, UnreadableQuestion } from '../task/QuestionCards.js';
import {
  attemptCommand,
  useTaskActions,
  useTaskData,
  type TaskActions,
  type TaskData,
} from '../task/task-data.js';
import { runErrorOf, taskErrors } from '../task/task-errors.js';
import type { TaskView } from '../task/task-model.js';
import { TaskNotLoaded } from '../task/TaskNotLoaded.js';
import { useAnswer } from '../task/use-answer.js';
import '../task/task.css';

export interface ListAnswerProps {
  readonly server: ServerEntry;
  readonly taskId: string;
  readonly title: string;
  readonly offline: OfflineMachine | null;
  readonly panelId: string;
  readonly onOpenTask: () => void;
  readonly onClose: () => void;
  readonly onCommand: (moves: boolean) => void;
  readonly onEdit: () => void;
}

function reporting(actions: TaskActions, onCommand: (moves: boolean) => void): TaskActions {
  const sent = async (moves: boolean, call: Promise<boolean>): Promise<boolean> => {
    const done = await call;
    if (done) onCommand(moves);
    return done;
  };
  return {
    ...actions,
    reply: (text, resume) => sent(resume, actions.reply(text, resume)),
    dismiss: (noteId) => sent(false, actions.dismiss(noteId)),
    answer: (...given) => sent(true, actions.answer(...given)),
    send: (text) => sent(true, actions.send(text)),
    stop: (text) => sent(true, actions.stop(text)),
    takeBack: () => sent(true, actions.takeBack()),
    done: () => sent(true, actions.done()),
    rerun: () => sent(true, actions.rerun()),
    setClosed: (closed) => sent(true, actions.setClosed(closed)),
    move: (status, startText) => sent(true, actions.move(status, startText)),
    startAnyway: (startText) => sent(true, actions.startAnyway(startText)),
    wakeNow: () => sent(true, actions.wakeNow()),
    runNow: () => sent(true, actions.runNow()),
  };
}

function LastMessage(props: { readonly view: TaskView }): ReactNode {
  const last = props.view.thread.findLast(
    ({ note }) => note.author === 'agent' && note.kind === 'comment',
  );
  if (last === undefined) return null;
  return last.body === null ? (
    <Text size="sm" c="dimmed">
      This note could not be read.
    </Text>
  ) : (
    <Markdown>{last.body}</Markdown>
  );
}

function Panel(props: ListAnswerProps & { readonly data: TaskData }): ReactNode {
  const { data, taskId, onOpenTask, onClose } = props;
  const view = data.notFound ? undefined : data.view;
  const actions = reporting(useTaskActions(data, taskId), props.onCommand);
  const question = view === undefined ? null : openQuestionOf(view);
  const answer = useAnswer(taskId, question);
  const now = useNow();
  const compact = useCompactShell();
  const phone = usePhone();
  const origin = useListOrigin();
  const panel = useRef<HTMLElement>(null);
  const shown = view !== undefined;
  useEffect(() => {
    if (shown) panel.current?.scrollIntoView({ block: 'nearest' });
  }, [shown]);

  // Events of a menu or a dialog bubble here from their portal, outside the panel in the document.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) return;
    event.preventDefault();
    onClose();
  };

  const body = (loaded: TaskView): ReactNode => {
    const rerun = taskMenuActions(loaded.task, false).includes('rerun')
      ? () => void attemptCommand(actions, actions.rerun)
      : null;
    return (
      <>
        <ErrorLine
          errors={taskErrors({
            action: actions.failure?.sentence ?? null,
            run: runErrorOf(loaded),
            refreshFailed: data.failure !== null,
          })}
          now={now}
          compact={compact}
          phone={phone}
          busy={actions.busy}
          onRerun={rerun}
          onRetry={actions.failure?.retriable === true ? actions.retry : null}
          onDismiss={actions.dismissFailure}
        />
        {question === null ? (
          <LastMessage view={loaded} />
        ) : question.questions === null ? (
          <>
            <UnreadableQuestion
              busy={actions.busy}
              onDismiss={() => void attemptCommand(actions, () => actions.dismiss(question.noteId))}
            />
            <LastMessage view={loaded} />
          </>
        ) : answer === null ? null : (
          <QuestionCards answer={answer} />
        )}
        <section aria-label="Task actions" className="rumo-composer">
          <Composer
            view={loaded}
            actions={actions}
            answer={answer}
            offline={props.offline}
            skills={data.skills}
            submitWithin={panel}
            onStartProposal={onOpenTask}
            onStartAnyway={() => void attemptCommand(actions, () => actions.startAnyway())}
            onShowCard={showQuestionCard}
          />
        </section>
      </>
    );
  };

  return (
    <section
      ref={panel}
      id={props.panelId}
      aria-label={`Answer ${props.title}`}
      className="rumo-list-answer"
      data-compact={compact ? '' : undefined}
      data-phone={phone ? '' : undefined}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onChange={props.onEdit}
    >
      {view === undefined ? <TaskNotLoaded data={data} /> : body(view)}
      <Anchor component={Link} to={`/tasks/${taskId}`} state={origin} onClick={onOpenTask}>
        Open task
      </Anchor>
    </section>
  );
}

function ScopedAnswer(props: ListAnswerProps): ReactNode {
  const data = useTaskData(props.taskId);
  if (data === null) return null;
  return (
    <LinkRulesProvider rules={data.linkRules}>
      <Panel {...props} data={data} />
    </LinkRulesProvider>
  );
}

export function ListAnswer(props: ListAnswerProps): ReactNode {
  return (
    <ServerScope server={props.server}>
      <ScopedAnswer {...props} />
    </ServerScope>
  );
}
