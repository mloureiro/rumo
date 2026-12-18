import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router';

import {
  LinkRulesProvider,
  useCompactShell,
  usePageTitle,
  useFailure,
  useSaveMarks,
} from '../../components/index.js';
import { offlineMachine, useMachinePresence } from '../../components/machines/index.js';
import { useMarkSeen } from '../backlog/proposal-seen.js';
import { BoardAlert } from '../board/index.js';
import { ProposalStartDialog } from '../board/ProposalStartDialog.js';
import { useNow } from '../../time/clock.js';
import { parseTime } from '../../time/format.js';
import { ActionPanel } from './ActionPanel.js';
import { useNeedsMeAttention } from './attention.js';
import {
  canEditPrompt,
  canFork,
  openQuestionOf,
  polishState,
  type PolishRewrite,
} from './action-model.js';
import { useTaskActions, useTaskData, type TaskData } from './task-data.js';
import { TaskDetails } from './TaskDetails.js';
import { TaskHeader } from './TaskHeader.js';
import { EditPromptDialog, ForkDialog, PolishDialog } from './PromptDialogs.js';
import { Thread, type PolishSupport } from './Thread.js';
import { unmetOf, type ThreadEntry } from './task-model.js';
import { TranscriptDrawer } from './TranscriptDrawer.js';
import { START_FAILED } from './WaitsLine.js';
import './task.css';

const LIVE_STATUSES = ['running', 'waiting'];
const PROMPT_AUTHORS = { user: 'You', agent: 'Agent', intake: 'Intake' } as const;

const isEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

function TaskBody(props: { readonly id: string; readonly data: TaskData }): ReactNode {
  const { id, data } = props;
  const { view } = data;
  const actions = useTaskActions(data, id);
  const now = useNow();
  const compact = useCompactShell();
  const marks = useSaveMarks({ toast: true });
  const presence = useMachinePresence();
  const [transcript, setTranscript] = useState(false);
  const [forking, setForking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [starting, setStarting] = useState(false);
  const startFailure = useFailure();
  const [polishing, setPolishing] = useState<{ rewrite: PolishRewrite; noteId: string } | null>(
    null,
  );
  usePageTitle(view?.title ?? 'Task');
  useNeedsMeAttention(view?.task.status);
  const markSeen = useMarkSeen();
  const marked = useRef(false);
  const proposal = view?.task.proposed === true && view.task.status === 'backlog';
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
            stateOf: (entry: ThreadEntry) => polishState(view, entry),
            apply: (entry: ThreadEntry, rewrite: PolishRewrite) =>
              setPolishing({ rewrite, noteId: entry.note.id }),
          },
    [view],
  );

  if (data.notFound) {
    return (
      <BoardAlert tone="danger" title="Task not found">
        This task does not exist or was removed.
      </BoardAlert>
    );
  }
  if (view === undefined) {
    return data.failure === null ? (
      <p className="rumo-task-loading">Loading the task…</p>
    ) : (
      <BoardAlert tone="danger">Could not load the task. {data.failure}</BoardAlert>
    );
  }

  const projectName =
    data.projects.find((project) => project.id === view.task.projectId)?.name ?? null;
  const hasTranscripts = data.features.includes('transcripts');
  const live = LIVE_STATUSES.includes(view.task.status);
  const formQuestion = openQuestionOf(view);
  const created = parseTime(view.task.createdAt);
  const offline = offlineMachine(
    view.task,
    (presence.machines ?? []).map(({ machine, lastSeenAt }) => ({
      name: machine.name,
      lastSeenAt,
    })),
    presence.onlineWithinSeconds,
    now,
  );
  const startAnyway = async (text?: string): Promise<void> => {
    startFailure.clear();
    restoreFocus.current = true;
    const started = await actions.startAnyway(text);
    if (!started) {
      restoreFocus.current = false;
      startFailure.report(START_FAILED);
    }
  };
  const details = (
    <TaskDetails
      view={view}
      data={data}
      actions={actions}
      marks={marks}
      taskId={id}
      live={live}
      compact={compact}
      projectName={projectName}
      offline={offline}
    />
  );

  return (
    <div className="rumo-task-page" data-compact={compact ? '' : undefined}>
      <div className="rumo-task-main">
        <TaskHeader
          view={view}
          titleRef={titleRef}
          projectName={projectName}
          actions={actions}
          marks={marks}
          now={now}
          compact={compact}
          onTranscript={hasTranscripts ? () => setTranscript(true) : null}
          onEditPrompt={canEditPrompt(view) ? () => setEditing(true) : null}
          onFork={canFork(view, data.features) ? () => setForking(true) : null}
          startFailed={startFailure.failure !== null}
          onStartAnyway={() => (proposal ? setStarting(true) : startAnyway())}
        />
        {data.failure === null ? null : (
          <BoardAlert tone="warn">
            Could not refresh the task. Showing the last version received; retrying.
          </BoardAlert>
        )}
        {view.alerts.map((alert) => (
          <BoardAlert key={alert} tone="danger">
            {alert}
          </BoardAlert>
        ))}
        {compact ? details : null}
        <Thread
          entries={view.thread}
          now={now}
          prompt={
            view.prompt === null
              ? null
              : { author: PROMPT_AUTHORS[view.task.createdBy], text: view.prompt, at: created }
          }
          polish={polish}
          openQuestionNoteId={
            formQuestion === null || formQuestion.questions === null ? null : formQuestion.noteId
          }
        />
        {hasTranscripts ? (
          <TranscriptDrawer
            data={data}
            taskId={id}
            live={live}
            opened={transcript}
            onClose={() => setTranscript(false)}
          />
        ) : null}
        <ActionPanel
          view={view}
          actions={actions}
          offline={offline}
          skills={data.skills}
          onStartProposal={() => setStarting(true)}
        />
      </div>
      {compact ? null : <aside className="rumo-task-aside">{details}</aside>}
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
          void actions.move('todo', text);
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
