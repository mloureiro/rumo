import { Button } from '@mantine/core';
import type { ReactNode } from 'react';

import { Plus } from '../../components/icons.js';
import { useNewTask } from '../../components/index.js';
import './list.css';

export function ListBlank(props: { readonly scope: string | null }): ReactNode {
  const { enabled, open } = useNewTask();
  return (
    <div className="rumo-list-blank">
      <h2>{props.scope === null ? 'Nothing parked yet' : `Nothing parked in ${props.scope}`}</h2>
      <p>
        Park a task here when it should not run yet. Workers never take a Backlog task; move it to
        Todo when it is ready. Tasks an agent proposes land here too, at the top.
      </p>
      <Button
        variant="default"
        leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        disabled={!enabled}
        onClick={() => open({ when: 'backlog' })}
      >
        New backlog task
      </Button>
    </div>
  );
}
