import { Button } from '@mantine/core';
import type { TaskStatus } from '@rumo/contract';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { EntityGlyph } from '../../components/IconGlyph.js';
import { StatusBadge } from '../../components/index.js';
import { HourglassSimple, Play } from '../../components/icons.js';
import type { Dependency } from './task-model.js';

const NOTES: Readonly<Partial<Record<TaskStatus, string>>> = {
  todo: 'Starts by itself when done.',
  backlog: 'Waits when moved to Todo.',
};

export function WaitsLine(props: {
  readonly dependencies: readonly Dependency[];
  readonly status: TaskStatus;
  readonly onStartAnyway: () => Promise<void> | void;
}): ReactNode {
  const { dependencies, status } = props;
  const [busy, setBusy] = useState(false);
  if (dependencies.length === 0) return null;
  const note = NOTES[status];
  const waiting = dependencies.some((dependency) => !dependency.met) && note !== undefined;
  const count = dependencies.length === 1 ? '1 task' : `${dependencies.length} tasks`;
  return (
    <div className="rumo-task-notice rumo-task-waits" role="group" aria-label="Waits for">
      <p className="rumo-task-notice-title">
        <HourglassSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
        {waiting ? 'Waits for' : 'Waited for'} {count}
      </p>
      <ul>
        {dependencies.map((dependency) => (
          <li key={dependency.id} className="rumo-task-waits-entry">
            <Link className="rumo-task-plain-link" to={`/tasks/${dependency.id}`}>
              <EntityGlyph value={dependency.icon} />
              {dependency.title}
            </Link>
            <StatusBadge status={dependency.status} />
            {dependency.state === null ? null : (
              <span className="rumo-task-waits-state">{dependency.state}</span>
            )}
          </li>
        ))}
      </ul>
      {waiting ? <p className="rumo-task-notice-note">{note}</p> : null}
      {waiting && status !== 'todo' ? (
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
    </div>
  );
}
