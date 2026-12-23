import { Anchor, Text } from '@mantine/core';
import type { Priority } from '@rumo/contract';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import {
  PRIORITY_LABELS,
  PRIORITY_LOOKS,
  PriorityBadge,
  StatusBadge,
} from '../../components/index.js';
import { parseServerEvent } from './server-event-model.js';
import type { RelatedTask } from './task-model.js';

function PriorityMark(props: { readonly priority: Priority }): ReactNode {
  const { priority } = props;
  return PRIORITY_LOOKS[priority] === undefined ? (
    PRIORITY_LABELS[priority]
  ) : (
    <PriorityBadge priority={priority} />
  );
}

function FollowUpStarted(props: {
  readonly id: string;
  readonly followUps: readonly RelatedTask[];
}): ReactNode {
  const followUp = props.followUps.find((candidate) => candidate.id === props.id);
  return (
    <>
      Follow-up{' '}
      {followUp === undefined ? (
        props.id
      ) : (
        <Anchor inherit underline="always" component={Link} to={`/tasks/${followUp.id}`}>
          {followUp.title}
        </Anchor>
      )}{' '}
      started by itself.
    </>
  );
}

export function ServerEventText(props: {
  readonly body: string;
  readonly followUps: readonly RelatedTask[];
}): ReactNode {
  const event = parseServerEvent(props.body);
  return (
    <Text component="div" size="sm" c="dimmed">
      {event === null ? (
        props.body
      ) : event.type === 'moved' ? (
        <>
          Moved from <StatusBadge status={event.from} /> to <StatusBadge status={event.to} />.
        </>
      ) : event.type === 'priority' ? (
        <>
          Priority <PriorityMark priority={event.from} /> → <PriorityMark priority={event.to} />.
        </>
      ) : (
        <FollowUpStarted id={event.id} followUps={props.followUps} />
      )}
    </Text>
  );
}
