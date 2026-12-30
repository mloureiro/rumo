import type { PrState } from '@rumo/contract';
import { useId, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { Link } from 'react-router';

import {
  GitMerge,
  GitPullRequest,
  LockSimple,
  Robot,
  Smiley,
  Tag as TagIcon,
} from '../../components/icons.js';
import { FormFailure } from '../../components/FormFailure.js';
import { IconGlyph } from '../../components/IconGlyph.js';
import { iconLabel } from '../../components/icon-label.js';
import type { OfflineMachine } from '../../components/machines/index.js';
import { PriorityBadge } from '../../components/PriorityBadge.js';
import { PullRequestClosed } from '../../components/PullRequestClosed.js';
import { AUTO_COMPACT_PERCENT } from '../../tasks/context-model.js';
import { cardUid, UNREADABLE_TITLE, type BoardCard } from '../../tasks/card-model.js';
import { ageOf, priorityShown, prStatesOf, pulses } from './badges.js';
import { useCardOpen } from './card-open.js';
import { offlineSentence, reasonOf, type ReasonKind } from './card-reason.js';
import './card.css';
import { CardReasonLine } from './CardReason.js';
import { Tag } from './Tag.js';

const PR_NAMES = { open: 'PR open', merged: 'PR merged', closed: 'PR closed' } as const;
const AGE_LESS = ['running', 'waiting', 'todo'];
const AGENT_STARTED = 'Started by agent';
const SPOKEN_KINDS: Partial<Record<ReasonKind, string>> = {
  question: 'Question: ',
  failure: 'Run failed: ',
};

export interface CardFaceProps {
  readonly card: BoardCard;
  readonly now: number;
  readonly projectName: string | null;
  readonly serverName: string | null;
  readonly usageHoldUntil: number | null;
  readonly offline: OfflineMachine | null;
  readonly unseen?: boolean;
  readonly articleRef?: Ref<HTMLElement>;
  readonly articleProps?: HTMLAttributes<HTMLElement>;
  readonly dragging?: boolean;
  readonly lifted?: boolean;
  readonly away?: boolean;
  readonly picked?: boolean;
  readonly grip?: ReactNode;
  readonly note?: ReactNode;
  readonly error?: string | null;
  readonly onOpen?: () => void;
}

export function PrIcon(props: { readonly state: PrState }): ReactNode {
  const { state } = props;
  const shared = {
    size: 'var(--rumo-icon-md)',
    role: 'img',
    'aria-label': PR_NAMES[state],
    'data-pr-state': state,
  };
  if (state === 'open') return <GitPullRequest weight="bold" {...shared} />;
  if (state === 'merged') return <GitMerge weight="bold" {...shared} />;
  return <PullRequestClosed {...shared} />;
}

function Labels(props: { readonly labels: readonly string[] }): ReactNode {
  const [first, ...rest] = props.labels;
  if (first === undefined) return null;
  return (
    <span className="rumo-card-name" title={props.labels.join(', ')}>
      <TagIcon size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      <span>{first}</span>
      {rest.length === 0 ? null : <span className="rumo-card-more">+{rest.length}</span>}
    </span>
  );
}

const sentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);

export function CardFace(props: CardFaceProps): ReactNode {
  const { card, now, projectName, serverName, usageHoldUntil, offline } = props;
  const { task } = card;
  const priority = priorityShown(card);
  const prs = prStatesOf(card);
  const reason = reasonOf(card, { now, usageHoldUntil, offline });
  const offlineNote =
    offline === null || task.machine === null ? null : offlineSentence(task.machine, offline, now);
  const age = !task.closed && AGE_LESS.includes(task.status) ? null : ageOf(card, now);
  const percent = card.context?.limit?.percent ?? 0;
  const contextFull = percent >= AUTO_COMPACT_PERCENT;
  const agentStarted = task.createdBy === 'agent' && !task.proposed;
  const described = [
    reason === null ? null : `${SPOKEN_KINDS[reason.kind] ?? ''}${reason.title}`,
    offlineNote === reason?.title ? null : offlineNote,
    card.labels.length === 0 ? null : `Labels: ${card.labels.join(', ')}`,
  ]
    .filter((part): part is string => part !== null)
    .map(sentence)
    .join(' ');
  const descriptionId = useId();
  const unreadable = card.title === UNREADABLE_TITLE;
  const footed =
    priority !== null ||
    serverName !== null ||
    projectName !== null ||
    card.labels.length > 0 ||
    contextFull ||
    card.proposals > 0 ||
    agentStarted ||
    age !== null;
  const open = useCardOpen(task.id, props.onOpen);

  return (
    <article
      ref={props.articleRef}
      className="rumo-card"
      data-status={task.status}
      data-open-question={task.openQuestion && !task.closed ? 'true' : undefined}
      data-unseen={props.unseen === true ? 'true' : undefined}
      data-dragging={props.dragging === true ? 'true' : undefined}
      data-lifted={props.lifted === true ? 'true' : undefined}
      data-card={cardUid(card)}
      data-away={props.away === true ? 'true' : undefined}
      data-picked={props.picked === true ? 'true' : undefined}
      onClick={open}
      {...props.articleProps}
    >
      {props.note}
      <div className="rumo-card-title">
        {props.unseen === true ? (
          <span className="rumo-card-unseen" role="img" aria-label="Not seen" title="Not seen" />
        ) : null}
        {unreadable ? (
          <span className="rumo-card-emoji">
            <LockSimple size="1em" weight="bold" aria-hidden="true" />
          </span>
        ) : card.icon === null ? null : (
          <span className="rumo-card-emoji" role="img" aria-label={iconLabel(card.icon)}>
            <IconGlyph
              value={card.icon}
              fallback={<Smiley size="1em" weight="bold" aria-hidden="true" />}
            />
          </span>
        )}
        <Link
          to={`/tasks/${task.id}`}
          draggable={false}
          data-move-focus="title"
          onClick={props.onOpen}
          data-unreadable={unreadable ? 'true' : undefined}
          aria-describedby={described === '' ? undefined : descriptionId}
        >
          {card.title}
        </Link>
        {prs.shown.length === 0 ? null : (
          <span className="rumo-card-prs">
            {prs.shown.map((state, index) => (
              <PrIcon key={`${state}:${index}`} state={state} />
            ))}
            {prs.more === 0 ? null : <span className="rumo-card-more">+{prs.more}</span>}
          </span>
        )}
        {props.grip}
      </div>
      {described === '' ? null : (
        <span id={descriptionId} hidden>
          {described}
        </span>
      )}
      {reason === null ? null : (
        <CardReasonLine
          reason={reason}
          twoLines={task.status === 'needs-me'}
          offlineNote={offlineNote}
          pulsing={offline === null && pulses(card, now)}
        />
      )}
      {!footed ? null : (
        <div className="rumo-card-foot">
          {priority === null ? null : <PriorityBadge priority={priority} />}
          {serverName === null ? null : (
            <span className="rumo-server-tag" title={serverName}>
              {serverName}
            </span>
          )}
          {projectName === null ? (
            <Labels labels={card.labels} />
          ) : (
            <span className="rumo-card-name" title={projectName}>
              <span>{projectName}</span>
            </span>
          )}
          {!contextFull ? null : (
            <span
              className="rumo-card-context"
              title={`Context of the last run. Auto-compacts at ${AUTO_COMPACT_PERCENT} %.`}
            >
              {Math.floor(percent)} % context
            </span>
          )}
          {card.proposals === 0 ? null : (
            <Tag tag={{ kind: 'proposals', label: `${card.proposals} proposed` }} />
          )}
          {!agentStarted ? null : (
            <span
              className="rumo-card-agent"
              role="img"
              aria-label={AGENT_STARTED}
              title="Created by its parent's agent and started without your Start"
            >
              <Robot size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            </span>
          )}
          {age === null ? null : <span className="rumo-card-age">{age}</span>}
        </div>
      )}
      <FormFailure reason={props.error ?? null} />
    </article>
  );
}
