import type { ReactNode } from 'react';

import { Plus } from '../../components/icons.js';
import { useNewTask } from '../../components/index.js';
import { boxLabel, EMPTY_LINES, type BoardBox } from './boxes.js';

export function EmptyColumnBox(props: { readonly box: BoardBox }): ReactNode {
  const { box } = props;
  const { enabled, open } = useNewTask();

  if (box === 'todo' || box === 'backlog') {
    return (
      <button
        type="button"
        className="rumo-empty-box rumo-empty-box-add"
        disabled={!enabled}
        aria-label={`New task in ${boxLabel(box)}`}
        onClick={() => open({ when: box === 'todo' ? 'now' : 'backlog' })}
      >
        <Plus size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
      </button>
    );
  }

  return <div className="rumo-empty-box">{EMPTY_LINES[box]}</div>;
}
