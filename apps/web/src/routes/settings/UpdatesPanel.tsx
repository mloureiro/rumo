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
  mayBeRestarting,
  pausedAndContinued,
  useRunningTasks,
  useTaskTitles,
  useUpdate,
  useUpdateAction,
  type UpdateAction,
} from '../../updates/index.js';
import { LastUpdateCard } from './LastUpdateCard.js';
import { Unavailable } from './settings-parts.js';
import { UpdateCard } from './UpdateCard.js';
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
  const machines = useMachinePresence().machines?.filter((one) => one.machine.revokedAt === null);
  const titleOf = useTaskTitles([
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

  const rows: TaskRow[] = running.map((card) => ({
    id: card.task.id,
    end: (
      <span className="rumo-update-end">
        {(machines?.length ?? 0) > 1 ? (
          <span className="rumo-settings-muted">{card.task.machine}</span>
        ) : null}
        <StatusBadge status="running" />
      </span>
    ),
  }));
  const tasksCut = state?.job?.waitingFor.length || running.length;
  const restarting = state?.job !== undefined && state.job !== null && mayBeRestarting(state.job);
  const readFailed = loadFailed(query) && !restarting;
  const failure = actionFailure(action.variables, action.error, state);
  const busy = action.isPending ? action.variables : null;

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
              oneMachine={(machines?.length ?? 0) <= 1}
              mayNeedYou={
                (machines?.length ?? 0) > 0 && machines?.every((one) => !one.machine.grant) === true
              }
              titleOf={titleOf}
              silentSince={query.isError ? query.dataUpdatedAt : null}
              busy={busy}
              headingRef={heading}
              onAction={run}
              onNow={() => {
                if (tasksCut > 0) setAsked('now');
                else run('now');
              }}
            />
            <LastUpdateCard
              state={state}
              titleOf={titleOf}
              busy={busy === 'back'}
              onBack={() => setAsked('back')}
            />
          </>
        )}
      </>
    );
  };

  return (
    <div className="rumo-settings-block">
      {body()}
      <VersionsCard />
      <ConfirmDialog
        opened={asked !== null}
        title={asked === 'back' ? `Go back to ${state?.canGoBack ?? ''}?` : 'Update now?'}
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
      >
        {asked === 'back'
          ? `The server restarts. Your data stays as it is.${running.length === 0 ? '' : ` ${pausedAndContinued(running.length)}`}`
          : `${pausedAndContinued(tasksCut)} What each one is doing at this moment is cut.`}
      </ConfirmDialog>
    </div>
  );
}
