import { Anchor } from '@mantine/core';
import type { Priority } from '@rumo/contract';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import {
  PRIORITY_LABELS,
  PRIORITY_LOOKS,
  PriorityBadge,
  STATUS_LOOKS,
} from '../../components/index.js';
import {
  Alarm,
  Archive,
  ArrowCounterClockwise,
  ArrowUp,
  ArrowUUpLeft,
  Check,
  CheckCircle,
  Clock,
  GitBranch,
  PaperPlaneRight,
  Pause,
  Stop,
  WarningCircle,
} from '../../components/icons.js';
import { eventTimeText, fullDateText, parseTime } from '../../time/format.js';
import { eventKindOf, parseServerEvent, type EventKind } from './server-event-model.js';
import type { RelatedTask, ThreadEntry } from './task-model.js';

const ICONS: Readonly<Record<Exclude<EventKind, { readonly moved: unknown }>, typeof Stop>> = {
  failure: WarningCircle,
  stop: Stop,
  pause: Pause,
  priority: ArrowUp,
  'follow-up': GitBranch,
  done: CheckCircle,
  closed: Archive,
  reopened: ArrowUUpLeft,
  rerun: ArrowCounterClockwise,
  clock: Clock,
  woken: Alarm,
  resumed: PaperPlaneRight,
  other: Check,
};

function EventIcon(props: { readonly kind: EventKind }): ReactNode {
  const { kind } = props;
  const Glyph = typeof kind === 'string' ? ICONS[kind] : STATUS_LOOKS[kind.moved].icon;
  return (
    <span
      className="rumo-task-event-icon"
      data-tone={typeof kind === 'string' ? kind : kind.moved}
      aria-hidden="true"
    >
      <Glyph size="var(--rumo-icon-md)" weight="bold" />
    </span>
  );
}

function PriorityMark(props: { readonly priority: Priority }): ReactNode {
  const { priority } = props;
  return PRIORITY_LOOKS[priority] === undefined ? (
    PRIORITY_LABELS[priority]
  ) : (
    <PriorityBadge priority={priority} />
  );
}

function Sentence(props: {
  readonly body: string;
  readonly followUps: readonly RelatedTask[];
}): ReactNode {
  const event = parseServerEvent(props.body);
  if (event?.type === 'moved') {
    return (
      <>
        Moved from {STATUS_LOOKS[event.from].label} to <b>{STATUS_LOOKS[event.to].label}</b>.
      </>
    );
  }
  if (event?.type === 'priority') {
    return (
      <>
        Priority <PriorityMark priority={event.from} /> → <PriorityMark priority={event.to} />.
      </>
    );
  }
  if (event?.type === 'follow-up-started') {
    const followUp = props.followUps.find((candidate) => candidate.id === event.id);
    return (
      <>
        Follow-up{' '}
        {followUp === undefined ? (
          event.id
        ) : (
          <Anchor inherit underline="always" component={Link} to={`/tasks/${followUp.id}`}>
            {followUp.title}
          </Anchor>
        )}{' '}
        started by itself.
      </>
    );
  }
  return props.body;
}

export function ThreadEvent(props: {
  readonly entry: ThreadEntry;
  readonly authorLabel: string;
  readonly followUps: readonly RelatedTask[];
  readonly owner: string;
  readonly now: number;
}): ReactNode {
  const { entry, followUps, owner, now } = props;
  const { note, body } = entry;
  const who =
    note.by === null || note.by === undefined ? null : note.by === owner ? 'you' : note.by;
  const created = parseTime(note.createdAt);
  return (
    <article
      className="rumo-task-event"
      aria-label={`${props.authorLabel} note`}
      data-author={note.author}
      data-kind="event"
    >
      <EventIcon kind={eventKindOf(note.author, body ?? '')} />
      <span className="rumo-task-event-text">
        {body === null ? (
          'This note could not be read.'
        ) : (
          <Sentence body={body} followUps={followUps} />
        )}
        {who === null ? null : <span className="rumo-task-event-who"> · {who}</span>}
        {created === null ? null : (
          <time dateTime={note.createdAt} title={fullDateText(created)}>
            {' '}
            · {eventTimeText(created, now)}
          </time>
        )}
      </span>
    </article>
  );
}
