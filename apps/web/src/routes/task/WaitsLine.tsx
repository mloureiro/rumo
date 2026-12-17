import { Anchor, Button } from '@mantine/core';
import type { TaskStatus } from '@rumo/contract';
import { Fragment, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { StatusBadge } from '../../components/index.js';
import { HourglassSimple, Play } from '../../components/icons.js';
import type { Dependency } from './task-model.js';

export const START_FAILED = 'The task could not be started. Try again.';

const NOTES: Readonly<Partial<Record<TaskStatus, string>>> = {
  todo: 'Starts by itself when done.',
  backlog: 'Waits when moved to Todo.',
};

export function WaitsLine(props: {
  readonly dependencies: readonly Dependency[];
  readonly status: TaskStatus;
  readonly failed: boolean;
  readonly onStartAnyway: () => Promise<void> | void;
}): ReactNode {
  const { dependencies, status } = props;
  const [busy, setBusy] = useState(false);
  if (dependencies.length === 0) return null;
  const note = NOTES[status];
  const waiting = dependencies.some((dependency) => !dependency.met) && note !== undefined;
  return (
    <div className="rumo-task-waits" role="group" aria-label="Waits for">
      <span className="rumo-task-waits-what">
        <span className="rumo-task-waits-label">
          <HourglassSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
          Waits for
        </span>{' '}
        {dependencies.map((dependency, index) => (
          <Fragment key={dependency.id}>
            <span className="rumo-task-waits-entry">
              <Anchor inherit component={Link} to={`/tasks/${dependency.id}`}>
                {dependency.title}
              </Anchor>{' '}
              <span className="rumo-task-waits-status">
                <StatusBadge status={dependency.status} />
                {index === dependencies.length - 1 ? '' : ','}
              </span>
            </span>
            {index === dependencies.length - 1 ? '' : ' '}
          </Fragment>
        ))}
      </span>
      {waiting ? <span className="rumo-task-waits-note">{note}</span> : null}
      {waiting ? (
        <Button
          variant="default"
          loading={busy}
          leftSection={<Play size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          onClick={() => {
            setBusy(true);
            void Promise.resolve(props.onStartAnyway()).finally(() => setBusy(false));
          }}
        >
          Start anyway
        </Button>
      ) : null}
      {props.failed ? (
        <span className="rumo-task-waits-error" role="alert">
          {START_FAILED}
        </span>
      ) : null}
    </div>
  );
}
