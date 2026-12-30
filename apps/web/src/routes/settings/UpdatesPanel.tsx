import { useEffect, useRef, useState, type ReactNode } from 'react';

import { ArrowCounterClockwise, DownloadSimple } from '../../components/icons.js';
import {
  ConfirmDialog,
  LoadFailed,
  LoadingShape,
  loadFailed,
  Notice,
  StatusBadge,
  useSilentReason,
} from '../../components/index.js';
import { useMachinePresence } from '../../components/machines/index.js';
import {
  actionFailure,
  byHandLabel,
  footnote,
  goBackTarget,
  mayBeRestarting,
  pausedAndContinued,
  useRunningTasks,
  useSilentTooLong,
  useTaskTitles,
  useUpdate,
  useUpdateAction,
  type UpdateAction,
} from '../../updates/index.js';
import { isNotAnswering, useServers } from '../../servers/index.js';
import { useNow } from '../../time/clock.js';
import { AutoUpdateCard } from './AutoUpdateCard.js';
import { CutList } from './CutList.js';
import { LastUpdateCard } from './LastUpdateCard.js';
import { Unavailable } from './settings-parts.js';
import { UpdateCard, WEB_CHANGE_TEXT } from './UpdateCard.js';
import type { TaskRow } from './UpdateTaskRows.js';
import { VersionsCard } from './VersionsCard.js';
import './updates.css';

export const HOSTED_TEXT = 'This server is updated where it is hosted.';
export const NOT_OWNER_TEXT = 'Only the owner of this server can update it.';
export const READ_FAILED = 'The state of the updates could not be read.';

const ICON = 'var(--rumo-icon-md)';
const FOCUS_AFTER_MS = 100;

export function UpdatesPanel(): ReactNode {
  const { serverId, availability, query } = useUpdate({ page: true });
  const state = query.data;
  const action = useUpdateAction(serverId);
  const running = useRunningTasks();
  const { machines } = useMachinePresence();
  // An older server app does not say which tasks are on this Mac.
  const here = state?.running;
  const titleOf = useTaskTitles([
    ...(here ?? []),
    ...(state?.job?.waitingFor ?? []),
    ...(state?.job?.tasks.map((task) => task.id) ?? []),
    ...(state?.result?.tasks.map((task) => task.id) ?? []),
  ]);
  const [asked, setAsked] = useState<'now' | 'back' | null>(null);
  const [pressed, setPressed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const silent = useSilentReason(asked === 'back' ? 'Go back' : 'Update now');

  // A button that goes away with its own press would leave the focus on the page's body.
  useEffect(() => {
    if (!pressed || action.isPending) return undefined;
    const timer = setTimeout(() => {
      if (document.activeElement === document.body) heading.current?.focus();
      setPressed(false);
    }, FOCUS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [pressed, action.isPending]);

  const run = (next: UpdateAction): void => {
    if (action.isPending) return;
    setPressed(true);
    action.mutate(next, { onSettled: () => setAsked(null) });
  };

  const now = useNow();
  const { connectionOf } = useServers();
  const view = serverId === null ? undefined : connectionOf(serverId);
  const serverAnswers = view !== undefined && !isNotAnswering(view);
  const tooLong = useSilentTooLong(serverId, query.dataUpdatedAt);
  const oneMachine = machines !== undefined && machines.length <= 1;
  const machineOf = (id: string): string | null =>
    here === undefined && (machines?.length ?? 0) > 1
      ? (running.find((card) => card.task.id === id)?.task.machine ?? null)
      : null;
  const runningHere = here ?? running.map((card) => card.task.id);
  const rows: TaskRow[] = runningHere.map((id) => ({
    id,
    end: (
      <span className="rumo-update-end">
        <span className="rumo-settings-muted">{machineOf(id)}</span>
        <StatusBadge status="running" />
      </span>
    ),
  }));
  // The ids the server gave are on this Mac. A running task of this page is only when there is one machine.
  const allHere = here !== undefined || oneMachine;
  const waitingFor = state?.job?.waitingFor ?? [];
  const tasksCut = waitingFor.length > 0 ? waitingFor : runningHere;
  const countCut = waitingFor.length > 0 || allHere ? tasksCut.length : null;
  const countRunning = allHere ? runningHere.length : null;
  const back = state === undefined ? null : goBackTarget(state);
  const webBack = asked === 'back' && back?.part === 'web';
  // Going back has no job yet, so no ids of its own.
  const listed = asked === 'back' && !webBack ? runningHere : asked === 'now' ? tasksCut : [];
  const allMachines = asked === 'back' ? !allHere : countCut === null;
  const restarting = state?.job !== undefined && state.job !== null && mayBeRestarting(state.job);
  const readFailed = loadFailed(query) && !restarting;
  const failure = actionFailure(action.variables, action.error, state);
  const busy = action.isPending ? action.variables : null;

  const note = state === undefined ? '' : footnote(state, now);

  const body = (): ReactNode => {
    if (availability === 'hosted') return <Unavailable>{HOSTED_TEXT}</Unavailable>;
    if (availability === 'forbidden') return <Unavailable>{NOT_OWNER_TEXT}</Unavailable>;
    return (
      <>
        {readFailed ? <LoadFailed onRetry={() => query.refetch()}>{READ_FAILED}</LoadFailed> : null}
        {state === undefined ? (
          readFailed || availability === 'unknown' ? null : (
            <div className="rumo-settings-card">
              <LoadingShape shape="card" />
            </div>
          )
        ) : (
          <>
            {failure === null ? null : <Notice tone="danger">{failure}</Notice>}
            <UpdateCard
              state={state}
              running={rows}
              allHere={allHere}
              serverAnswers={serverAnswers}
              mayNeedYou={
                (machines?.length ?? 0) > 0 && machines?.every((one) => !one.machine.grant) === true
              }
              titleOf={titleOf}
              silent={query.isError}
              tooLong={tooLong}
              busy={busy}
              headingRef={heading}
              onAction={run}
              onBack={() => setAsked('back')}
              onNow={() => {
                if (tasksCut.length > 0) setAsked('now');
                else run('now');
              }}
            />
            <LastUpdateCard
              state={state}
              titleOf={titleOf}
              busy={busy === 'back'}
              onBack={() => setAsked('back')}
            />
            {note === '' ? null : <p className="rumo-settings-note">{note}</p>}
            {state.auto === null ? null : (
              <AutoUpdateCard
                serverId={serverId}
                state={state}
                byHand={byHandLabel(state, rows.length > 0)}
              />
            )}
          </>
        )}
      </>
    );
  };

  return (
    <div className="rumo-settings-block">
      {body()}
      <VersionsCard appVersion={state?.installed ?? null} />
      <ConfirmDialog
        opened={asked !== null}
        title={
          asked === 'back'
            ? `Go back to ${webBack ? 'browser client ' : ''}${back?.to ?? ''}?`
            : 'Update now?'
        }
        onClose={() => setAsked(null)}
        confirmLabel={asked === 'back' ? 'Go back' : 'Update now'}
        confirmIcon={
          asked === 'back' ? (
            <ArrowCounterClockwise size={ICON} weight="bold" aria-hidden="true" />
          ) : (
            <DownloadSimple size={ICON} weight="bold" aria-hidden="true" />
          )
        }
        busy={action.isPending}
        blocked={silent}
        onConfirm={() => {
          if (asked !== null) run(asked);
        }}
        {...(listed.length === 0
          ? {}
          : {
              note: (
                <CutList
                  ids={listed}
                  allMachines={allMachines}
                  titleOf={titleOf}
                  machineOf={machineOf}
                />
              ),
            })}
      >
        {asked !== 'back'
          ? `${pausedAndContinued(countCut)} What each one is doing at this moment is cut.`
          : webBack
            ? WEB_CHANGE_TEXT
            : `The server restarts. Your data stays as it is.${runningHere.length === 0 ? '' : ` ${pausedAndContinued(countRunning)}`}`}
      </ConfirmDialog>
    </div>
  );
}
