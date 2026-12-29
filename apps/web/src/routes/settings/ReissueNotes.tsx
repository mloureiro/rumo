import type { ReactNode } from 'react';

import { Notice } from '../../components/index.js';
import { useTaskList } from '../../tasks/task-list.js';
import { DialogTasks } from './DialogTasks.js';

export function ReissueNotes(props: { readonly name: string; readonly grant: boolean }): ReactNode {
  const { name, grant } = props;
  const running = (useTaskList().tasks.data ?? []).filter(
    (card) => card.task.machine === name && card.task.status === 'running',
  );
  return (
    <>
      <ul className="rumo-reissue-effects">
        {grant ? <li>May act as me turns off.</li> : null}
        <li>
          What {name} published (skills, lanes, usage and feeds) is cleared until it publishes
          again.
        </li>
      </ul>
      {running.length === 0 ? null : (
        <Notice tone="warn">
          <div className="rumo-notice-title">
            {name} runs {running.length} {running.length === 1 ? 'task' : 'tasks'} now.
          </div>
          <DialogTasks tasks={running} />
        </Notice>
      )}
    </>
  );
}
