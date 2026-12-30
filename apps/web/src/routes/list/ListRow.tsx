import { useDraggable } from '@dnd-kit/core';
import { VisuallyHidden } from '@mantine/core';
import {
  useContext,
  useRef,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { Link } from 'react-router';

import { FormFailure } from '../../components/FormFailure.js';
import { iconLabel } from '../../components/icon-label.js';
import { DotsSixVertical, LockSimple, Smiley } from '../../components/icons.js';
import { IconGlyph } from '../../components/IconGlyph.js';
import type { OfflineMachine } from '../../components/machines/index.js';
import { PriorityBadge } from '../../components/PriorityBadge.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import { UNREADABLE_TITLE, cardUid, type BoardCard } from '../../tasks/card-model.js';
import { agoText, parseTime } from '../../time/format.js';
import {
  priorityShown,
  prStatesOf,
  pulses,
  tagsOf,
  type TagKind,
  type TagSpec,
} from '../board/badges.js';
import { useCardOpen } from '../board/card-open.js';
import { reasonOf } from '../board/card-reason.js';
import { CardReasonLine } from '../board/CardReason.js';
import { CardControlsContext } from '../moving/move-context.js';
import { MoveGrip } from '../moving/MoveGrip.js';
import { useListOrigin } from '../../tasks/task-origin.js';
import '../board/card.css';
import { PrIcon } from '../board/CardFace.js';
import { useSyncedPulse } from '../board/live-pulse.js';
import { Tag } from '../board/Tag.js';
import type { ListKey } from './list-filter.js';
import './list.css';
import { timeOf } from './list-time.js';
import { closedReasonOf } from './closed-reason.js';
import { MachineMark } from './MachineMark.js';
import { useOpenOnServer } from './row-open.js';
import { SmallIcon } from './SmallIcon.js';

export interface ProposalOrigin {
  readonly id: string;
  readonly title: string;
  readonly icon: string | null;
}

export interface RowProject {
  readonly name: string;
  readonly icon: string | null;
}

export interface ListRowProps {
  readonly card: BoardCard;
  readonly group: ListKey;
  readonly now: number;
  readonly phone: boolean;
  readonly unseen: boolean;
  readonly serverName: string | null;
  readonly project: RowProject | null;
  readonly origin: ProposalOrigin | null;
  readonly usageHoldUntil: number | null;
  readonly offline: OfflineMachine | null;
  readonly error: string | null;
  readonly actions: ReactNode;
  readonly panel?: ReactNode;
}

interface FaceProps extends ListRowProps {
  readonly handle: ReactNode;
  readonly rowRef?: Ref<HTMLLIElement>;
  readonly rowProps?: HTMLAttributes<HTMLLIElement>;
  readonly note?: ReactNode;
  readonly dragging?: boolean;
  readonly picked?: boolean;
  readonly lifted?: boolean;
  readonly away?: boolean;
}

const LEADING: readonly TagKind[] = ['question', 'waits', 'usage-hold', 'proposed'];

const leads = ({ kind }: TagSpec): boolean => LEADING.includes(kind);

const AGED: Readonly<Partial<Record<ListKey, 'createdAt' | 'updatedAt'>>> = {
  proposals: 'createdAt',
  backlog: 'createdAt',
  closed: 'updatedAt',
};

const timeText = (card: BoardCard, group: ListKey, now: number): string | null => {
  const field = AGED[group];
  if (field === undefined) return timeOf(card, now);
  const at = parseTime(card.task[field]);
  return at === null ? null : agoText(at, now);
};

function Meta(props: ListRowProps): ReactNode {
  const { card, group, now, origin, offline } = props;
  const listOrigin = useListOrigin();
  const openOnServer = useOpenOnServer();
  const tags = tagsOf(card, { now, usageHoldUntil: props.usageHoldUntil })
    .filter(({ kind }) => kind !== 'label')
    .filter(({ kind }) => group !== 'proposals' || kind !== 'proposed');
  const leading = tags
    .filter(leads)
    .sort((left, right) => LEADING.indexOf(left.kind) - LEADING.indexOf(right.kind));
  const closedReason = closedReasonOf(card);
  const halted = offline?.running === true;
  const time = halted ? null : timeText(card, group, now);
  const whenRef = useRef<HTMLSpanElement>(null);
  const pulsing = group === 'running' && !halted && pulses(card, now);
  useSyncedPulse(whenRef, pulsing);
  return (
    <div className="rumo-list-meta">
      {props.serverName === null ? null : (
        <span className="rumo-server-tag">{props.serverName}</span>
      )}
      {leading.map((tag) => (
        <Tag key={tag.kind} tag={tag} />
      ))}
      {group !== 'proposals' ? null : (
        <span className="rumo-list-origin">
          {origin === null ? (
            'Proposed by an agent'
          ) : (
            <>
              Agent of{' '}
              <Link
                to={`/tasks/${origin.id}`}
                state={listOrigin}
                onClick={() => openOnServer(card)}
              >
                <SmallIcon icon={origin.icon} />
                {origin.title}
              </Link>
            </>
          )}
        </span>
      )}
      {props.project === null ? null : (
        <span className="rumo-list-project">
          <SmallIcon icon={props.project.icon} />
          <span>{props.project.name}</span>
        </span>
      )}
      {group === 'closed' ? <StatusBadge status={card.task.status} /> : null}
      {closedReason === null ? null : (
        <span className="rumo-list-closed-reason">{closedReason}</span>
      )}
      <MachineMark card={card} offline={offline} now={now} />
      {tags
        .filter((tag) => !leads(tag))
        .map((tag) => (
          <Tag key={`${tag.kind}:${tag.label}`} tag={tag} />
        ))}
      {time === null ? null : (
        <span
          ref={whenRef}
          className="rumo-list-when"
          data-live={group === 'running' ? 'true' : undefined}
          data-pulse={pulsing ? 'true' : undefined}
        >
          <span className="rumo-list-when-text">{time}</span>
        </span>
      )}
    </div>
  );
}

const holdPage = (event: KeyboardEvent<HTMLElement>): void => {
  const onTitle = event.target instanceof Element && event.target.matches('[data-move-focus]');
  if (event.key === ' ' && onTitle) event.preventDefault();
};

export function ListRowFace(props: FaceProps): ReactNode {
  const { card, group, unseen } = props;
  const priority = priorityShown(card);
  const prs = prStatesOf(card);
  const openOnServer = useOpenOnServer();
  const onOpen = (): void => openOnServer(card);
  const origin = useListOrigin();
  const open = useCardOpen(card.task.id, onOpen, origin);
  const unreadable = card.title === UNREADABLE_TITLE;
  const answering = props.panel !== undefined && props.panel !== null;
  const reason =
    group === 'needs-me'
      ? reasonOf(card, { now: props.now, usageHoldUntil: props.usageHoldUntil, offline: null })
      : null;
  const failed = reason?.kind === 'failure';
  const failure = failed && !answering ? reason : null;
  const locked = reason?.icon === 'locked' && !answering ? reason : null;
  const preview = group === 'needs-me' && !failed ? card.note : null;
  return (
    <li
      ref={props.rowRef}
      className="rumo-list-row"
      data-row={cardUid(card)}
      data-card={cardUid(card)}
      data-away={props.away === true ? 'true' : undefined}
      data-kind={group}
      aria-label={unseen ? `${card.title}, not seen` : card.title}
      data-phone={props.phone ? 'true' : undefined}
      data-unseen={unseen ? 'true' : undefined}
      data-dragging={props.dragging === true ? 'true' : undefined}
      data-picked={props.picked === true ? 'true' : undefined}
      data-lifted={props.lifted === true ? 'true' : undefined}
      onClick={open}
      onKeyDown={holdPage}
      {...props.rowProps}
    >
      {props.note}
      <div className="rumo-list-top">
        {props.handle}
        <div className="rumo-list-body">
          <div className="rumo-list-title">
            <span className="rumo-list-name">
              {unseen ? <span className="rumo-list-dot" aria-hidden="true" /> : null}
              {unreadable ? (
                <LockSimple size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
              ) : null}
              {card.icon === null ? null : (
                <span className="rumo-list-emoji" role="img" aria-label={iconLabel(card.icon)}>
                  <IconGlyph
                    value={card.icon}
                    fallback={<Smiley size="1em" weight="bold" aria-hidden="true" />}
                  />
                </span>
              )}
              <Link
                to={`/tasks/${card.task.id}`}
                state={origin}
                onClick={onOpen}
                data-move-focus="title"
                data-unseen={unseen ? 'true' : undefined}
                data-unreadable={unreadable ? 'true' : undefined}
              >
                {card.title}
              </Link>
            </span>
            {priority === null ? null : <PriorityBadge priority={priority} />}
            {prs.shown.length === 0 ? null : (
              <span className="rumo-card-prs">
                {prs.shown.map((state, index) => (
                  <PrIcon key={`${state}:${index}`} state={state} />
                ))}
                {prs.more === 0 ? null : <span className="rumo-card-more">+{prs.more}</span>}
              </span>
            )}
          </div>
          {failure !== null ? (
            <>
              <VisuallyHidden>Run failed: </VisuallyHidden>
              <CardReasonLine reason={failure} twoLines offlineNote={null} pulsing={false} />
            </>
          ) : locked !== null ? (
            <p className="rumo-list-preview">
              <LockSimple size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />{' '}
              {locked.text}
            </p>
          ) : preview === null ? null : (
            <p className="rumo-list-preview">{preview}</p>
          )}
          <Meta {...props} />
        </div>
        {props.actions}
      </div>
      {props.panel}
      <FormFailure reason={props.error} />
    </li>
  );
}

export function ListHandle(props: { readonly lifted?: boolean }): ReactNode {
  return (
    <span
      className={props.lifted === true ? 'rumo-list-handle' : 'rumo-list-handle-slot'}
      aria-hidden="true"
    >
      {props.lifted === true ? <DotsSixVertical size="var(--rumo-icon-md)" weight="bold" /> : null}
    </span>
  );
}

export function ReorderableRow(
  props: ListRowProps & {
    readonly picked: boolean;
    readonly away: boolean;
    readonly note?: ReactNode;
  },
): ReactNode {
  const controls = useContext(CardControlsContext);
  const drag = useDraggable({ id: cardUid(props.card) });
  const keys = controls?.keysFor(props.card);
  return (
    <ListRowFace
      {...props}
      dragging={drag.isDragging}
      rowRef={drag.setNodeRef}
      {...(keys === undefined ? {} : { rowProps: keys })}
      handle={
        <MoveGrip
          card={props.card}
          className="rumo-list-handle"
          picked={props.picked}
          buttonRef={drag.setActivatorNodeRef}
          buttonProps={drag.listeners ?? {}}
        />
      }
    />
  );
}
