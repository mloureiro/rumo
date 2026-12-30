import type { WireTranscriptRun } from '@rumo/contract';
import { useState, type ReactNode } from 'react';

import { stoppedSentence, type OfflineMachine } from '../../../components/machines/index.js';
import { homePath, RunsOn, type RunsOnValue } from '../../../components/runs-on/index.js';
import { Desktop, Shuffle, Warning, WifiSlash } from '../../../components/icons.js';
import { ConfirmDialog, useSilentReason, type SaveMarks } from '../../../components/index.js';
import { agoText } from '../../../time/format.js';
import { DetailRow } from '../DetailRow.js';
import { ANY_MACHINE_TEXT, placeTarget } from '../details-model.js';
import type { TaskActions, TaskData } from '../task-data.js';
import type { TaskView } from '../task-model.js';
import { LockedValue } from './LockedValue.js';

const ICON = 'var(--rumo-icon-md)';

const LIST = new Intl.ListFormat('en');

const watchesStop = (watches: TaskView['watches']): string | null => {
  if (watches.length === 0) return null;
  const names = LIST.format(watches.map(({ text }) => text));
  return watches.length === 1 ? `Its watch ${names} stops.` : `Its watches ${names} stop.`;
};

export type LastRun = Pick<WireTranscriptRun, 'machine' | 'directoryId'>;

export function PlaceRow(props: {
  readonly view: TaskView;
  readonly data: TaskData;
  readonly actions: TaskActions;
  readonly marks: SaveMarks;
  readonly projectName: string | null;
  readonly offline: OfflineMachine | null;
  readonly lastRun: LastRun | null;
  readonly now: number;
  readonly lockedReason: string | undefined;
}): ReactNode {
  const { view, data, actions, marks, projectName, offline, lastRun, now, lockedReason } = props;
  const { task } = view;
  const [pending, setPending] = useState<RunsOnValue>(null);
  const [asking, setAsking] = useState(false);
  const running = task.status === 'running';
  const value: RunsOnValue =
    task.machine !== null && task.directoryId !== null
      ? { machine: task.machine, directoryId: task.directoryId }
      : null;
  const pathOf = (directoryId: string | null): string | null =>
    directoryId === null
      ? null
      : (data.directories.find((directory) => directory.id === directoryId)?.path ?? null);
  const pinnedPath = pathOf(task.directoryId) ?? view.legacyDirectory;
  const lastPath = pathOf(lastRun?.directoryId ?? null);
  const legacyOnly = task.directoryId === null ? view.legacyDirectory : null;
  const locked = lockedReason !== undefined;
  const silent = useSilentReason('Drop session and change');

  const place = (next: RunsOnValue): void =>
    void marks.apply('runs-on', () => actions.configure({ place: next }));
  const choose = (next: RunsOnValue): void => {
    if (next?.machine === value?.machine && next?.directoryId === value?.directoryId) return;
    if (task.sessionId !== null) {
      setPending(next);
      setAsking(true);
      return;
    }
    place(next);
  };

  const stopping = watchesStop(view.watches);

  return (
    <>
      <DetailRow
        label={running ? 'Running on' : 'Runs on'}
        marks={marks}
        name="runs-on"
        note={
          <>
            {pinnedPath !== null && (value !== null || locked || legacyOnly !== null) ? (
              <p className="rumo-details-under rumo-task-path" title={pinnedPath}>
                {homePath(pinnedPath)}
              </p>
            ) : task.machine === null ? (
              <p className="rumo-details-under">
                {lastRun === null ? (
                  'the first free one takes it'
                ) : (
                  <>
                    last run on {lastRun.machine}
                    {lastPath === null ? null : (
                      <>
                        {' · '}
                        <span className="rumo-task-path" title={lastPath}>
                          {homePath(lastPath)}
                        </span>
                      </>
                    )}
                  </>
                )}
              </p>
            ) : null}
            {offline === null ? null : (
              <p className="rumo-details-under" data-tone="offline">
                <WifiSlash size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />{' '}
                {offline.stopped !== null && task.machine !== null
                  ? stoppedSentence(task.machine, offline.stopped)
                  : offline.lastSeenAt === null
                    ? 'offline, never seen'
                    : `offline, last seen ${agoText(offline.lastSeenAt, now)}`}
              </p>
            )}
          </>
        }
      >
        {locked ? (
          <LockedValue
            reason={lockedReason}
            icon={
              task.machine === null ? (
                <Shuffle size={ICON} weight="bold" aria-hidden="true" />
              ) : (
                <Desktop size={ICON} weight="bold" aria-hidden="true" />
              )
            }
          >
            {task.machine ?? ANY_MACHINE_TEXT}
          </LockedValue>
        ) : (
          <RunsOn
            value={value}
            projectId={task.projectId}
            projectLabel={projectName ?? 'this project'}
            keepUnlisted={{ path: pinnedPath }}
            onChange={choose}
            problemsOnly
          />
        )}
      </DetailRow>
      <ConfirmDialog
        opened={asking}
        title="Change where it runs"
        onClose={() => setAsking(false)}
        confirmLabel="Drop session and change"
        confirmIcon={<Warning size={ICON} weight="bold" aria-hidden="true" />}
        blocked={silent}
        onConfirm={() => {
          setAsking(false);
          place(pending);
        }}
      >
        This task has a session on {task.machine ?? 'a machine'}. Running it on{' '}
        {placeTarget(pending?.machine ?? null, pathOf(pending?.directoryId ?? null))} drops that
        session: the next run starts fresh there.
        {stopping === null ? null : <span className="rumo-details-watch-stops">{stopping}</span>}
      </ConfirmDialog>
    </>
  );
}
