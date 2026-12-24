import type { TaskStatus } from '@rumo/contract';
import type { ReactNode } from 'react';

import { Plus } from '../../components/icons.js';
import { useNewTask } from '../../components/index.js';
import { DROP_LINES, EMPTY_LINES } from './columns.js';

export function EmptyColumnBox(props: {
  readonly status: TaskStatus;
  readonly over: boolean;
}): ReactNode {
  const { status, over } = props;
  const { enabled, open } = useNewTask();
  const dropLine = over ? DROP_LINES[status] : undefined;

  if (status === 'todo' || status === 'backlog') {
    return (
      <button
        type="button"
        className="rumo-empty-box rumo-empty-box-add"
        data-over={over ? 'true' : undefined}
        disabled={!enabled}
        aria-label={status === 'todo' ? 'New task in Todo' : 'New task in Backlog'}
        onClick={() => open({ when: status === 'todo' ? 'now' : 'backlog' })}
      >
        {dropLine === undefined ? (
          <Plus size={36} weight="bold" aria-hidden="true" />
        ) : (
          <span className="rumo-empty-box-drop">{dropLine}</span>
        )}
      </button>
    );
  }

  return (
    <div className="rumo-empty-box" data-over={over ? 'true' : undefined}>
      {dropLine ?? EMPTY_LINES[status] ?? 'No tasks.'}
    </div>
  );
}
