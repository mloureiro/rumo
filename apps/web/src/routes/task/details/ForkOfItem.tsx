import { getClientTaskRoute } from '@rumo/contract';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { callRoute } from '../../../auth/api.js';
import { useServers } from '../../../servers/index.js';
import { attemptTaskField } from '../../../tasks/card-model.js';
import { boardKey } from '../../../tasks/task-list.js';
import type { TaskData } from '../task-data.js';
import { RelatedItem } from './RelatedItem.js';

const ORIGINAL = 'The original task';

export function ForkOfItem(props: { readonly data: TaskData; readonly id: string }): ReactNode {
  const { data, id } = props;
  const { clientOf } = useServers();
  const source = useQuery({
    queryKey: [...boardKey(data.serverId, data.keys.keyId), 'fork-of', id],
    queryFn: async ({ signal }) => {
      const client = clientOf(data.serverId);
      if (client === null) return null;
      const { task } = await callRoute(client, getClientTaskRoute, { id }, { signal });
      const [title, icon] = await Promise.all([
        attemptTaskField(data.keys, 'title', task, task.title),
        attemptTaskField(data.keys, 'icon', task, task.icon),
      ]);
      return {
        title,
        icon: icon === '' ? null : icon,
        status: task.closed ? ('closed' as const) : task.status,
      };
    },
  });
  return (
    <RelatedItem
      id={id}
      title={source.data?.title ?? ORIGINAL}
      icon={source.data?.icon ?? null}
      status={source.data?.status ?? null}
    />
  );
}
