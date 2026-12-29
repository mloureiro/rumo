import { getClientTaskRoute } from '@rumo/contract';
import { Anchor } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { callRoute } from '../../../auth/api.js';
import { StatusBadge, type SaveMarks } from '../../../components/index.js';
import { useServers } from '../../../servers/index.js';
import { attemptTaskField } from '../../../tasks/card-model.js';
import { boardKey } from '../../../tasks/task-list.js';
import { DetailRow } from '../DetailRow.js';
import type { TaskData } from '../task-data.js';

const ORIGINAL = 'The original task';

export function ForkOfRow(props: {
  readonly data: TaskData;
  readonly id: string;
  readonly marks: SaveMarks;
}): ReactNode {
  const { data, id } = props;
  const { clientOf } = useServers();
  const source = useQuery({
    queryKey: [...boardKey(data.serverId, data.keys.keyId), 'fork-of', id],
    queryFn: async ({ signal }) => {
      const client = clientOf(data.serverId);
      if (client === null) return null;
      const { task } = await callRoute(client, getClientTaskRoute, { id }, { signal });
      return {
        title: await attemptTaskField(data.keys, 'title', task, task.title),
        status: task.closed ? ('closed' as const) : task.status,
      };
    },
  });
  return (
    <DetailRow label="Fork of" marks={props.marks} name="forkOf">
      <Anchor inherit component={Link} to={`/tasks/${id}`}>
        {source.data?.title ?? ORIGINAL}
      </Anchor>
      {source.data == null ? null : <StatusBadge status={source.data.status} />}
    </DetailRow>
  );
}
