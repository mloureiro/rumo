import type { ReactNode } from 'react';

import { Plus } from '../../components/icons.js';
import { useNewTask } from '../../components/index.js';
import { boxLabel, EMPTY_LINES, type BoardBox } from './boxes.js';
import { DROP_LINES } from './columns.js';

export function EmptyColumnBox(props: {
  readonly box: BoardBox;
  readonly over: boolean;
}): ReactNode {
  const { box, over } = props;
  const { enabled, open } = useNewTask();
  const dropLine = over && box !== 'proposals' && box !== 'closed' ? DROP_LINES[box] : undefined;

  if (box === 'todo' || box === 'backlog') {
    return (
      <button
        type="button"
        className="rumo-empty-box rumo-empty-box-add"
        data-over={over ? 'true' : undefined}
        disabled={!enabled}
        aria-label={`New task in ${boxLabel(box)}`}
        onClick={() => open({ when: box === 'todo' ? 'now' : 'backlog' })}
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
      {dropLine ?? EMPTY_LINES[box]}
    </div>
  );
}
