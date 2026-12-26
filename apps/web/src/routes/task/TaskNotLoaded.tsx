import type { ReactNode } from 'react';

import { LoadingShape } from '../../components/index.js';
import { BoardAlert } from '../board/index.js';
import type { TaskData } from './task-data.js';

export function TaskNotLoaded(props: {
  readonly data: Pick<TaskData, 'notFound' | 'failure'>;
}): ReactNode {
  const { notFound, failure } = props.data;
  if (notFound) {
    return (
      <BoardAlert tone="danger" title="Task not found">
        This task does not exist or was removed.
      </BoardAlert>
    );
  }
  return failure === null ? (
    <LoadingShape shape="rows" />
  ) : (
    <BoardAlert tone="danger">{failure}</BoardAlert>
  );
}
