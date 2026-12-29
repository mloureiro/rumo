import { Anchor } from '@mantine/core';
import type { Priority } from '@rumo/contract';
import { useId, useState, type ReactNode } from 'react';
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
  Eye,
  GitBranch,
  Info,
  NotePencil,
  PaperPlaneRight,
  Pause,
  Stop,
  Warning,
} from '../../components/icons.js';
import { firstSentence, restOfNote } from '../../tasks/failure.js';
import { fullDateText, parseTime } from '../../time/format.js';
import { eventText, momentText } from './task-top-model.js';
import { eventKindOf, parseServerEvent, type EventKind } from './server-event-model.js';
import type { RelatedTask, ThreadEntry } from './task-model.js';

const ICONS: Readonly<Record<Exclude<EventKind, { readonly moved: unknown }>, typeof Stop>> = {
  failure: Warning,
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
  watch: Eye,
  resumed: PaperPlaneRight,
  note: Info,
  edited: NotePencil,
  other: Check,
};

const FILLED: readonly EventKind[] = ['done', 'pause', 'stop'];

function EventIcon(props: { readonly kind: EventKind }): ReactNode {
  const { kind } = props;
  const Glyph = typeof kind === 'string' ? ICONS[kind] : STATUS_LOOKS[kind.moved].icon;
  return (
    <span
      className="rumo-task-event-icon"
      data-tone={typeof kind === 'string' ? kind : kind.moved}
      aria-hidden="true"
    >
      <Glyph
        size="var(--rumo-icon-md)"
        weight={
          typeof kind !== 'string'
            ? STATUS_LOOKS[kind.moved].weight
            : FILLED.includes(kind)
              ? 'fill'
              : 'bold'
        }
      />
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
  readonly followed: boolean;
  readonly now: number;
}): ReactNode {
  const event = parseServerEvent(props.body);
  const stop = props.followed ? '' : '.';
  if (event?.type === 'moved') {
    return (
      <>
        Moved from {STATUS_LOOKS[event.from].label} to <b>{STATUS_LOOKS[event.to].label}</b>
        {stop}
      </>
    );
  }
  if (event?.type === 'priority') {
    return (
      <>
        Priority <PriorityMark priority={event.from} /> → <PriorityMark priority={event.to} />
        {stop}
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
        started by itself{stop}
      </>
    );
  }
  const text = eventText(props.body, props.now);
  return props.followed ? text.replace(/(?<!\.)\.$/u, '') : text;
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
  const kind = eventKindOf(note.author, body ?? '', note.kind);
  const [open, setOpen] = useState(false);
  const restId = useId();
  const long = kind === 'failure' || kind === 'watch' || kind === 'note' || kind === 'edited';
  const full = long ? (body?.trim() ?? '') : '';
  const headline = kind === 'edited' ? (full.split('\n')[0] ?? '') : firstSentence(full);
  const rest = kind === 'edited' ? full.slice(headline.length).trim() : restOfNote(full);
  return (
    <article
      className="rumo-task-event"
      aria-label={`${props.authorLabel} note`}
      data-author={note.author}
      data-kind="event"
    >
      <EventIcon kind={kind} />
      <div className="rumo-task-event-text">
        {body === null ? (
          'This note could not be read.'
        ) : (
          <Sentence
            body={full === '' ? body : headline}
            followUps={followUps}
            now={now}
            followed={who !== null || created !== null}
          />
        )}
        {who === null ? null : (
          <span className="rumo-task-event-who">
            {note.author === 'server' ? ' by ' : ' · '}
            {who}
          </span>
        )}
        {created === null ? null : (
          <time dateTime={note.createdAt} title={fullDateText(created)}>
            {' '}
            · {momentText(created, now)}
          </time>
        )}
        {rest === '' ? null : (
          <>
            {' · '}
            <button
              type="button"
              className="rumo-task-event-more"
              aria-expanded={open}
              aria-controls={restId}
              onClick={() => setOpen((current) => !current)}
            >
              {open ? 'Hide details' : 'Show details'}
            </button>
            <pre id={restId} className="rumo-task-event-rest" hidden={!open}>
              {rest}
            </pre>
          </>
        )}
      </div>
    </article>
  );
}
