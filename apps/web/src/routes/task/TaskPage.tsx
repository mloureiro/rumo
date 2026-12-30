import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';

import {
  LinkRulesProvider,
  useCompactShell,
  useIsSilent,
  usePageTitle,
  usePhone,
  useSaveMarks,
} from '../../components/index.js';
import { offlineMachine, useMachinePresence } from '../../components/machines/index.js';
import { useMarkSeen } from '../list/proposal-seen.js';
import { ProposalStartDialog } from '../board/ProposalStartDialog.js';
import { useNow } from '../../time/clock.js';
import { useNeedsMeAttention } from './attention.js';
import {
  canEditPrompt,
  canFork,
  openQuestionOf,
  polishState,
  queueNotice,
  startNotice,
  taskMenuActions,
  type PolishRewrite,
} from './action-model.js';
import { Composer, PinnedPanel } from './composer/index.js';
import { QuestionCards, UnreadableQuestion } from './QuestionCards.js';
import { questionLead } from './question-model.js';
import { useAnswer } from './use-answer.js';
import { attemptCommand, useTaskActions, useTaskData, type TaskData } from './task-data.js';
import { DetailsSidebar } from './details/index.js';
import { ErrorLine } from './ErrorLine.js';
import { RunsTab, useRuns } from './RunsTab.js';
import { TaskNotices } from './TaskNotices.js';
import { TaskNotLoaded } from './TaskNotLoaded.js';
import { RUN_PARAM, TAB_PARAM, TaskTabs, tabOf, tabSearch } from './TaskTabs.js';
import { TaskTop } from './TaskTop.js';
import { runErrorOf, taskErrors } from './task-errors.js';
import { EditPromptDialog, ForkDialog, PolishDialog } from './PromptDialogs.js';
import type { PolishSupport } from './PolishCard.js';
import { lacksFolder, showRunsOn } from './runs-on-control.js';
import { Thread } from './Thread.js';
import { unmetOf, type ThreadEntry } from './task-model.js';
import { stopNoteOf } from './task-top-model.js';
import { WhoLine } from './WhoLine.js';
import './task.css';

const LIVE_STATUSES = ['running', 'waiting'];

const isEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

function useConversationPlace(shown: boolean, column: HTMLElement | null): void {
  const place = useRef<number | null>(null);
  useLayoutEffect(() => {
    const scroller = column ?? document.documentElement;
    if (!shown) {
      scroller.scrollTop = 0;
      return undefined;
    }
    if (place.current !== null) scroller.scrollTop = place.current;
    const source = column ?? window;
    const remember = (): void => {
      place.current = scroller.scrollTop;
    };
    source.addEventListener('scroll', remember, { passive: true });
    return () => source.removeEventListener('scroll', remember);
  }, [shown, column]);
}

function TaskBody(props: { readonly id: string; readonly data: TaskData }): ReactNode {
  const { id, data } = props;
  const { view } = data;
  const actions = useTaskActions(data, id);
  const silent = useIsSilent();
  const now = useNow();
  const compact = useCompactShell();
  const phone = usePhone();
  const navigate = useNavigate();
  const state: unknown = useLocation().state;
  const [params] = useSearchParams();
  const marks = useSaveMarks();
  const presence = useMachinePresence();
  const [forking, setForking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [wantedCard, setWantedCard] = useState<string | null>(null);
  const cardReached = useCallback(() => setWantedCard(null), []);
  const [starting, setStarting] = useState(false);
  const [polishing, setPolishing] = useState<{ rewrite: PolishRewrite; noteId: string } | null>(
    null,
  );
  const question = view === undefined ? null : openQuestionOf(view);
  const answer = useAnswer(id, question);
  usePageTitle(view?.title ?? 'Task');
  useNeedsMeAttention(view?.task.status);
  const markSeen = useMarkSeen();
  const marked = useRef(false);
  const proposal = view?.task.proposed === true && view.task.status === 'backlog';
  const hasTranscripts = data.features.includes('transcripts');
  const tab = tabOf(params.get(TAB_PARAM), { runs: hasTranscripts, details: compact });
  const live = view !== undefined && LIVE_STATUSES.includes(view.task.status);
  const runs = useRuns(data, id, hasTranscripts, live && tab === 'runs');
  const [column, setColumn] = useState<HTMLDivElement | null>(null);
  useConversationPlace(tab === 'conversation', compact ? null : column);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const restoreFocus = useRef(false);
  const unmetCount = view === undefined ? 0 : unmetOf(view).length;
  useEffect(() => {
    if (!restoreFocus.current || unmetCount > 0 || view?.task.status === 'backlog') return;
    restoreFocus.current = false;
    if (document.activeElement === document.body) titleRef.current?.focus();
  }, [unmetCount, view?.task.status]);
  useEffect(() => {
    if (!proposal || marked.current) return;
    marked.current = true;
    markSeen(data, [id]).catch(() => undefined);
  }, [proposal, markSeen, data, id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Backspace' && !isEditable(event.target)) event.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const polish = useMemo<PolishSupport | null>(
    () =>
      view === undefined
        ? null
        : {
            parent: view.parent,
            parentPrompt: view.parentPrompt?.text ?? null,
            stateOf: (entry: ThreadEntry) => polishState(view, entry),
            apply: (entry: ThreadEntry, rewrite: PolishRewrite) =>
              setPolishing({ rewrite, noteId: entry.note.id }),
          },
    [view],
  );

  if (data.notFound || view === undefined) return <TaskNotLoaded data={data} />;

  const projectName =
    data.projects.find((project) => project.id === view.task.projectId)?.name ?? null;
  const offline = offlineMachine(
    view.task,
    (presence.machines ?? []).map(({ machine, lastSeenAt, stopped }) => ({
      name: machine.name,
      lastSeenAt,
      stopped,
    })),
    presence.onlineWithinSeconds,
    now,
  );
  const placed = presence.machines?.find(({ machine }) => machine.name === view.task.machine);
  const away =
    placed?.online === false
      ? {
          lastSeenAt: placed.lastSeenAt,
          stopped: placed.stopped ?? null,
          running: view.task.status === 'running',
          overPause: placed.stopped !== undefined,
        }
      : null;
  const halted = offline?.running === true;
  const attempt = (call: () => Promise<boolean>): Promise<void> => attemptCommand(actions, call);
  const startAnyway = (text?: string): Promise<void> => {
    restoreFocus.current = true;
    return attempt(async () => {
      const done = await actions.startAnyway(text);
      if (!done) restoreFocus.current = false;
      return done;
    });
  };
  const offered = taskMenuActions(
    view.task,
    view.task.status === 'todo' && view.task.next === 'resume',
  );
  const menuRun = (
    action: (typeof offered)[number],
    call: () => Promise<boolean>,
  ): (() => void) | null => (offered.includes(action) ? () => void attempt(call) : null);
  const rerun = menuRun('rerun', actions.rerun);
  const runError = runErrorOf(view);
  const errors = taskErrors({
    action: actions.failure?.sentence ?? null,
    run: runError,
    refreshFailed: data.failure !== null && !silent,
  });
  const reveal = (): void => {
    if (tab !== 'conversation') {
      void navigate({ search: tabSearch(params, 'conversation') }, { state });
    }
  };
  const openRuns = (runId?: string): void =>
    void navigate({ search: tabSearch(params, 'runs', runId) }, { state });
  const placeable = !view.task.closed && !LIVE_STATUSES.includes(view.task.status);
  const openRunsOn = (): void => {
    if (compact && tab !== 'details') {
      void navigate({ search: tabSearch(params, 'details') }, { state });
    }
    requestAnimationFrame(showRunsOn);
  };
  const details = (
    <DetailsSidebar
      view={view}
      data={data}
      actions={actions}
      marks={marks}
      taskId={id}
      live={live}
      compact={compact}
      projectName={projectName}
      offline={away}
      halted={halted}
      runs={runs.data}
      params={params}
      now={now}
    />
  );

  const tabs = (
    <TaskTabs
      tab={tab}
      params={params}
      entries={view.thread.length}
      runs={hasTranscripts ? { count: runs.data?.length ?? null } : null}
      details={compact}
    />
  );

  return (
    <div
      className="rumo-task-page"
      data-compact={compact ? '' : undefined}
      data-phone={phone ? '' : undefined}
    >
      <div className="rumo-task-head">
        <TaskTop
          view={view}
          titleRef={titleRef}
          actions={actions}
          marks={marks}
          busy={actions.busy}
          now={now}
          halted={halted}
          tabs={tabs}
          menu={{
            onMarkDone: menuRun('markDone', actions.done),
            onEditPrompt: canEditPrompt(view) ? () => setEditing(true) : null,
            onStop: menuRun('stop', () => actions.stop()),
            onRerun: rerun,
            onMoveToBacklog: menuRun('moveToBacklog', () => actions.move('backlog')),
            onFork: canFork(view, data.features) ? () => setForking(true) : null,
            onTranscript: hasTranscripts ? () => openRuns() : null,
            onClose: menuRun('close', () => actions.setClosed(true)),
          }}
        />
        <ErrorLine
          errors={errors}
          now={now}
          compact={compact}
          phone={phone}
          busy={actions.busy}
          onRerun={rerun}
          onRetry={actions.failure?.retriable === true ? actions.retry : null}
          onDismiss={actions.dismissFailure}
          onRunsOn={placeable && lacksFolder(runError?.detail ?? null) ? openRunsOn : undefined}
        />
      </div>
      <div className="rumo-task-body">
        <div className="rumo-task-main">
          <div
            className="rumo-task-scroll"
            ref={setColumn}
            data-thread-scroll={compact ? undefined : ''}
            tabIndex={compact ? undefined : 0}
            {...(compact
              ? {}
              : { role: 'region', 'aria-label': tab === 'runs' ? 'Runs' : 'Conversation' })}
          >
            <div className="rumo-task-conversation" hidden={tab !== 'conversation'}>
              <Thread
                shown={tab === 'conversation'}
                wantedCard={wantedCard}
                onCardReached={cardReached}
                notices={
                  <TaskNotices
                    view={view}
                    starts={startNotice(view, now, offline) ?? queueNotice(view, now, offline)}
                    runs={runs.data?.length ?? null}
                    now={now}
                    onStartAnyway={async () => {
                      if (proposal) setStarting(true);
                      else await startAnyway();
                    }}
                  />
                }
                followUps={view.followUps}
                entries={view.thread}
                owner={data.keys.owner}
                now={now}
                prompt={view.prompt}
                stopNoteId={stopNoteOf(view)}
                polish={polish}
                openQuestion={
                  question === null
                    ? null
                    : {
                        noteId: question.noteId,
                        bare: question.questions === null,
                        lead:
                          question.questions === null
                            ? null
                            : questionLead(
                                view.thread.find(({ note }) => note.id === question.noteId)?.body ??
                                  null,
                                question.questions,
                              ),
                        card:
                          question.questions === null ? (
                            <UnreadableQuestion
                              busy={actions.busy}
                              onDismiss={() => void attempt(() => actions.dismiss(question.noteId))}
                              who={
                                <WhoLine
                                  author="Agent"
                                  robot={false}
                                  kind="Question"
                                  createdAt={question.askedAt}
                                  now={now}
                                />
                              }
                            />
                          ) : answer === null ? null : (
                            <QuestionCards answer={answer} headed />
                          ),
                      }
                }
              />
            </div>
            {tab === 'runs' ? (
              <RunsTab
                data={data}
                taskId={id}
                live={live && !halted}
                runs={runs}
                chosen={params.get(RUN_PARAM)}
                named={compact}
                now={now}
                onChoose={openRuns}
                onClose={() =>
                  void navigate({ search: tabSearch(params, 'conversation') }, { state })
                }
              />
            ) : null}
            {tab === 'details' ? details : null}
          </div>
          <PinnedPanel label="Task actions">
            <Composer
              view={view}
              actions={actions}
              answer={answer}
              offline={offline}
              skills={data.skills}
              submitWithin={null}
              onStartProposal={() => setStarting(true)}
              onStartAnyway={() => void startAnyway()}
              onShowCard={(cardId) => {
                setWantedCard(cardId);
                reveal();
              }}
            />
          </PinnedPanel>
        </div>
        {compact ? null : details}
      </div>
      <ForkDialog
        taskId={id}
        opened={forking}
        onClose={() => setForking(false)}
        onFork={actions.fork}
      />
      {canEditPrompt(view) ? (
        <EditPromptDialog
          taskId={id}
          opened={editing}
          initial={{ title: view.title, text: view.prompt ?? '' }}
          onClose={() => setEditing(false)}
          onSave={actions.editPrompt}
        />
      ) : null}
      <PolishDialog
        rewrite={polishing?.rewrite ?? null}
        parentTitle={view.parent?.title ?? 'the parent task'}
        onClose={() => setPolishing(null)}
        onApply={(rewrite) =>
          actions.applyPolish({
            polishId: polishing?.noteId ?? '',
            title: rewrite.title,
            text: rewrite.prompt,
          })
        }
      />
      <ProposalStartDialog
        proposal={
          starting
            ? { id, title: view.title, text: view.prompt ?? '', blockers: unmetOf(view) }
            : null
        }
        onClose={() => setStarting(false)}
        onStart={(text) => {
          setStarting(false);
          void attempt(() => actions.move('todo', text));
        }}
        onStartAnyway={(text) => {
          setStarting(false);
          void startAnyway(text);
        }}
      />
    </div>
  );
}

export function TaskPage(): ReactNode {
  const { id } = useParams();
  const data = useTaskData(id ?? '');
  if (id === undefined || data === null) return null;
  return (
    <LinkRulesProvider rules={data.linkRules}>
      <TaskBody key={id} id={id} data={data} />
    </LinkRulesProvider>
  );
}
