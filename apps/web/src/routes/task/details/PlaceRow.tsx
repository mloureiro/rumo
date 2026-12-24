import { useState, type ReactNode } from 'react';

import type { OfflineMachine } from '../../../components/machines/index.js';
import { RunsOn, type RunsOnValue } from '../../../components/runs-on/index.js';
import { Desktop, Shuffle, Warning, WifiSlash } from '../../../components/icons.js';
import { ConfirmDialog, type SaveMarks } from '../../../components/index.js';
import { DetailRow } from '../DetailRow.js';
import { ANY_MACHINE_TEXT, placeTarget } from '../details-model.js';
import type { TaskActions, TaskData } from '../task-data.js';
import type { TaskView } from '../task-model.js';
import { LockedValue } from './LockedValue.js';

const ICON = 'var(--rumo-icon-md)';

export function PlaceRow(props: {
  readonly view: TaskView;
  readonly data: TaskData;
  readonly actions: TaskActions;
  readonly marks: SaveMarks;
  readonly projectName: string | null;
  readonly offline: OfflineMachine | null;
  readonly lockedReason: string | undefined;
}): ReactNode {
  const { view, data, actions, marks, projectName, offline, lockedReason } = props;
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
  const legacyOnly = task.directoryId === null ? view.legacyDirectory : null;
  const locked = lockedReason !== undefined;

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

  return (
    <>
      <DetailRow
        label={running ? 'Running on' : 'Runs on'}
        marks={marks}
        name="runs-on"
        note={
          locked && pinnedPath !== null ? (
            <p className="rumo-task-note rumo-details-path" title={pinnedPath}>
              <bdi dir="ltr">{pinnedPath}</bdi>
            </p>
          ) : !locked && legacyOnly !== null ? (
            <p className="rumo-task-note rumo-task-path">{legacyOnly}</p>
          ) : null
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
            {offline === null ? null : (
              <>
                <WifiSlash
                  className="rumo-details-offline"
                  size={ICON}
                  weight="bold"
                  aria-hidden="true"
                />
                offline
              </>
            )}
          </LockedValue>
        ) : (
          <RunsOn
            value={value}
            projectId={task.projectId}
            projectLabel={projectName ?? 'this project'}
            keepUnlisted={{ path: pinnedPath }}
            onChange={choose}
            hidePinnedLine
          />
        )}
      </DetailRow>
      <ConfirmDialog
        opened={asking}
        title="Change where it runs"
        onClose={() => setAsking(false)}
        confirmLabel="Drop session and change"
        confirmIcon={<Warning size={ICON} weight="bold" aria-hidden="true" />}
        onConfirm={() => {
          setAsking(false);
          place(pending);
        }}
      >
        This task has a session on {task.machine ?? 'a machine'}. Running it on{' '}
        {placeTarget(pending?.machine ?? null, pathOf(pending?.directoryId ?? null))} drops that
        session: the next run starts fresh there.
      </ConfirmDialog>
    </>
  );
}
