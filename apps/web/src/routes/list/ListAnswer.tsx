import { Anchor } from '@mantine/core';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { Link } from 'react-router';

import { ArrowUpRight } from '../../components/icons.js';
import { useDraftStore } from '../../drafts/index.js';
import {
  LinkRulesProvider,
  useCompactShell,
  useIsSilent,
  usePhone,
} from '../../components/index.js';
import type { OfflineMachine } from '../../components/machines/index.js';
import { ServerScope, type ServerEntry } from '../../servers/index.js';
import { useListOrigin } from '../../tasks/task-origin.js';
import { useNow } from '../../time/clock.js';
import { BoardAlert } from '../board/index.js';
import { openQuestionOf, taskMenuActions } from '../task/action-model.js';
import { Composer, PinnedPanel } from '../task/composer/index.js';
import { replyDraftName } from '../task/compose.js';
import { ErrorLine } from '../task/ErrorLine.js';
import { PullRequestMark } from '../task/Attachments.js';
import { showQuestionCard } from '../task/question-card.js';
import { initialPicks, type Choice, type Question } from '../task/question-model.js';
import { QUESTION_HINT, QuestionCards, UnreadableQuestion } from '../task/QuestionCards.js';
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
import { WhoLine } from '../task/WhoLine.js';
import '../task/task.css';
import type { ListKey } from './list-filter.js';
import { GROUP_WORDS } from './list-words.js';
import { ListMessage } from './ListMessage.js';
import { useBringFocusedIntoView } from './use-bring-focused-into-view.js';
import { useReturnFocus } from './use-return-focus.js';

export interface ListAnswerProps {
  readonly server: ServerEntry;
  readonly taskId: string;
  readonly title: string;
  readonly offline: OfflineMachine | null;
  readonly panelId: string;
  readonly onOpenTask: () => void;
  readonly onClose: () => void;
  readonly onSending: (under: boolean) => void;
  readonly onCommand: (moves: boolean, unsent: boolean) => void;
  readonly onEdit: () => void;
  readonly onPick: (own: boolean) => void;
  readonly held: { readonly group: ListKey | null } | null;
  readonly openedByPress: RefObject<boolean>;
}

type Command = {
  [Name in keyof TaskActions]: TaskActions[Name] extends (...args: never[]) => Promise<boolean>
    ? Name
    : never;
}[keyof TaskActions];

function reporting(
  actions: TaskActions,
  onSending: (under: boolean) => void,
  onCommand: (moves: boolean, unsent: boolean) => void,
  holdsOtherText: (text: string) => boolean,
  watch: (call: Promise<boolean>) => Promise<boolean>,
): TaskActions {
  const sent = async (moves: boolean, call: Promise<boolean>, text?: string): Promise<boolean> => {
    if (moves) onSending(true);
    const done = await watch(call);
    if (done) onCommand(moves, text !== undefined && holdsOtherText(text));
    if (moves) onSending(false);
    return done;
  };
  const commands: Pick<TaskActions, Command> = {
    setPriority: (priority) => sent(false, actions.setPriority(priority)),
    configure: (change) => sent(false, actions.configure(change)),
    setProject: (projectId) => sent(false, actions.setProject(projectId)),
    setEpic: (epicId) => sent(false, actions.setEpic(epicId)),
    setLabels: (labels) => sent(false, actions.setLabels(labels)),
    setIcon: (icon) => sent(false, actions.setIcon(icon)),
    reply: (text, resume, noteId) => sent(resume, actions.reply(text, resume, noteId), text),
    dismiss: (noteId) => sent(false, actions.dismiss(noteId)),
    answer: (...given) => sent(true, actions.answer(...given), given[3]),
    send: (text, noteId) => sent(true, actions.send(text, noteId), text),
    stop: (text, noteId) => sent(true, actions.stop(text, noteId), text),
    takeBack: () => sent(true, actions.takeBack()),
    done: () => sent(true, actions.done()),
    rerun: () => sent(true, actions.rerun()),
    setClosed: (closed) => sent(true, actions.setClosed(closed)),
    move: (status, startText) => sent(true, actions.move(status, startText)),
    startAnyway: (startText) => sent(true, actions.startAnyway(startText)),
    wakeNow: () => sent(true, actions.wakeNow()),
    runNow: () => sent(true, actions.runNow()),
  };
  return { ...actions, ...commands };
}

const hasOwnPicks = (questions: readonly Question[], choices: readonly Choice[]): boolean => {
  const fresh = initialPicks(questions);
  return choices.some((choice, index) => {
    const start = fresh[index];
    return (
      start !== undefined &&
      (choice.other !== start.other ||
        choice.picks.length !== start.picks.length ||
        choice.picks.some((pick) => !start.picks.includes(pick)))
    );
  });
};

function MovedLine(props: { readonly group: ListKey | null }): ReactNode {
  if (props.group === null) {
    return (
      <p className="rumo-list-moved" role="status">
        This task left the List. It stays here until you close it.
      </p>
    );
  }
  const { name, icon: Glyph, weight } = GROUP_WORDS[props.group];
  const tone =
    props.group === 'proposals' ? 'var(--rumo-proposal)' : `var(--rumo-status-${props.group})`;
  return (
    <p className="rumo-list-moved" role="status">
      <Glyph size="var(--rumo-icon-sm)" weight={weight} color={tone} aria-hidden="true" />
      <span>This task moved to {name}. It stays here until you send or close it.</span>
    </p>
  );
}

// A number key picks without moving the focus, so nothing else scrolls its option clear of the bar.
const bringPickedIntoView = (event: KeyboardEvent): void => {
  if (event.ctrlKey || event.metaKey || event.altKey || !/^[1-9]$/.test(event.key)) return;
  const target = event.target as HTMLElement;
  if (target.matches('textarea, input:not([type=radio], [type=checkbox])')) return;
  const options = target
    .closest('.rumo-task-question-block')
    ?.querySelectorAll('input[type=radio], input[type=checkbox]');
  options?.[Number(event.key) - 1]?.scrollIntoView({ block: 'nearest' });
};

function Panel(props: ListAnswerProps & { readonly data: TaskData }): ReactNode {
  const { data, taskId, onOpenTask, onClose } = props;
  const view = data.notFound ? undefined : data.view;
  const panel = useRef<HTMLElement>(null);
  const focus = useReturnFocus(panel);
  const drafts = useDraftStore();
  const holdsOtherText = (text: string): boolean => {
    const draft = drafts?.read(replyDraftName(taskId))?.trim() ?? '';
    return draft !== '' && draft !== text.trim();
  };
  const actions = reporting(
    useTaskActions(data, taskId),
    props.onSending,
    props.onCommand,
    holdsOtherText,
    focus.watch,
  );
  const question = view === undefined ? null : openQuestionOf(view);
  const answer = useAnswer(taskId, question);
  const now = useNow();
  const silent = useIsSilent();
  const compact = useCompactShell();
  const phone = usePhone();
  const origin = useListOrigin();
  const shown = view !== undefined;
  const own = answer === null ? null : hasOwnPicks(answer.questions, answer.choices);
  const { onPick } = props;
  useLayoutEffect(() => {
    if (own !== null) onPick(own);
  }, [own, onPick]);
  const { openedByPress } = props;
  useEffect(() => {
    // A panel that comes back with its server or its chip was not asked for, and moves nothing.
    if (!shown || !openedByPress.current) return;
    panel.current?.closest('.rumo-list-row')?.scrollIntoView({ block: 'nearest' });
    // A row taller than the window can leave its first question under the answer bar.
    // The text areas of the cards take their height a frame after they are drawn.
    const frame = requestAnimationFrame(() => {
      openedByPress.current = false;
      panel.current
        ?.querySelector('.rumo-task-question-block')
        ?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [shown, openedByPress]);

  // Events of a menu or a dialog bubble here from their portal, outside the panel in the document.
  const bringFocusedIntoView = useBringFocusedIntoView();

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (!(event.target instanceof Node && event.currentTarget.contains(event.target))) return;
    event.preventDefault();
    onClose();
  };

  const moved = (loaded: TaskView | undefined): ReactNode => {
    if (props.held === null) return null;
    const closed = loaded?.task.closed === true ? 'closed' : null;
    return <MovedLine group={props.held.group ?? closed} />;
  };

  const body = (loaded: TaskView): ReactNode => {
    const last = loaded.thread.findLast(
      ({ note }) => note.author === 'agent' && note.kind === 'comment',
    );
    const asked = question?.questions?.map((entry) => entry.question) ?? [];
    const said = loaded.thread.find(({ note }) => note.id === question?.noteId)?.body?.trim() ?? '';
    const lead = said === '' || [...asked, asked.join(' ')].includes(said) ? null : said;
    const message =
      last === undefined ? null : (
        <ListMessage key={last.note.id} entry={last} now={now} asked={asked} />
      );
    const rerun = taskMenuActions(loaded.task, false).includes('rerun')
      ? () => void attemptCommand(actions, actions.rerun)
      : null;
    return (
      <>
        <ErrorLine
          errors={taskErrors({
            action: actions.failure?.sentence ?? null,
            run: runErrorOf(loaded),
            refreshFailed: data.failure !== null && !silent,
          })}
          now={now}
          compact={compact}
          phone={phone}
          busy={actions.busy}
          onRerun={rerun}
          onRetry={actions.failure?.retriable === true ? actions.retry : null}
          onDismiss={actions.dismissFailure}
        />
        {moved(loaded)}
        {message}
        {question?.questions != null || loaded.prs.length === 0 ? null : (
          <ul className="rumo-task-list">
            {loaded.prs.map((pr) => (
              <li key={pr.id} className="rumo-task-pr">
                <PullRequestMark pr={pr} />
              </li>
            ))}
          </ul>
        )}
        {question === null || question.questions !== null ? null : (
          <UnreadableQuestion
            busy={actions.busy}
            onDismiss={() => void attemptCommand(actions, () => actions.dismiss(question.noteId))}
          />
        )}
        {question === null || answer === null ? null : (
          <>
            <WhoLine
              author="Agent"
              robot
              kind="Question"
              createdAt={question.askedAt}
              now={now}
              after={<span className="rumo-task-question-hint">· {QUESTION_HINT}</span>}
            />
            {lead === null ? null : <p className="rumo-list-ask">{lead}</p>}
            <QuestionCards answer={answer} headed />
          </>
        )}
        <PinnedPanel
          label="Task actions"
          frame=".rumo-list-answer"
          floating={compact || answer !== null}
          floor={compact ? 'var(--list-bar-floor, 0px)' : undefined}
        >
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
        </PinnedPanel>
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
      onClickCapture={focus.press}
      onKeyDownCapture={bringPickedIntoView}
      onFocusCapture={bringFocusedIntoView}
    >
      <Anchor component={Link} to={`/tasks/${taskId}`} state={origin} onClick={onOpenTask}>
        <ArrowUpRight size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
        Open task
      </Anchor>
      {view === undefined ? (
        <>
          {moved(view)}
          {silent && !data.notFound ? (
            <BoardAlert tone="warn">
              {props.server.name} is not answering. This task loads when it answers.
            </BoardAlert>
          ) : (
            <TaskNotLoaded data={data} />
          )}
        </>
      ) : (
        body(view)
      )}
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
