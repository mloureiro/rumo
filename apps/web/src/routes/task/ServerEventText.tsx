import { Text } from '@mantine/core';
import type { Priority } from '@rumo/contract';
import type { ReactNode } from 'react';

import {
  PRIORITY_LABELS,
  PRIORITY_LOOKS,
  PriorityBadge,
  StatusBadge,
} from '../../components/index.js';
import { parseServerEvent } from './server-event-model.js';

function PriorityMark(props: { readonly priority: Priority }): ReactNode {
  const { priority } = props;
  return PRIORITY_LOOKS[priority] === undefined ? (
    PRIORITY_LABELS[priority]
  ) : (
    <PriorityBadge priority={priority} />
  );
}

export function ServerEventText(props: { readonly body: string }): ReactNode {
  const event = parseServerEvent(props.body);
  return (
    <Text component="div" size="sm" c="dimmed">
      {event === null ? (
        props.body
      ) : event.type === 'moved' ? (
        <>
          Moved from <StatusBadge status={event.from} /> to <StatusBadge status={event.to} />.
        </>
      ) : (
        <>
          Priority <PriorityMark priority={event.from} /> → <PriorityMark priority={event.to} />.
        </>
      )}
    </Text>
  );
}
