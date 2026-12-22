import { Tooltip, VisuallyHidden } from '@mantine/core';
import type { PrState } from '@rumo/contract';
import { useMediaQuery } from '@mantine/hooks';
import {
  useId,
  useRef,
  useState,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { Link, useNavigate } from 'react-router';

import { STATUS_LOOKS } from '../../components/badge-maps.js';
import {
  Desktop,
  GitMerge,
  GitPullRequest,
  Prohibit,
  Smiley,
  WifiSlash,
} from '../../components/icons.js';
import { IconGlyph } from '../../components/IconGlyph.js';
import { iconLabel } from '../../components/icon-label.js';
import { isPinned, type OfflineMachine } from '../../components/machines/index.js';
import { PriorityBadge } from '../../components/PriorityBadge.js';
import { priorityShown, prStatesOf, pulses, tagsOf, timeOf } from './badges.js';
import './card.css';
import { Tag } from './Tag.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { COARSE_QUERY } from './slice-open.js';
import { ContextLine } from './ContextLine.js';
import { agoText } from '../../time/format.js';
import { useSyncedPulse } from './live-pulse.js';

const INTERACTIVE = 'a, button, input, select, textarea, [tabindex]';

const PR_ICONS = { open: GitPullRequest, merged: GitMerge, closed: Prohibit } as const;
const PR_NAMES = { open: 'PR open', merged: 'PR merged', closed: 'PR closed' } as const;

export interface CardFaceProps {
  readonly card: BoardCard;
  readonly now: number;
  readonly projectName: string | null;
  readonly serverName: string | null;
  readonly usageHoldUntil: number | null;
  readonly offline: OfflineMachine | null;
  readonly articleRef?: Ref<HTMLElement>;
  readonly articleProps?: HTMLAttributes<HTMLElement>;
  readonly dragging?: boolean;
  readonly lifted?: boolean;
  readonly onOpen?: () => void;
}

function PrIcon(props: { readonly state: PrState }): ReactNode {
  const Glyph = PR_ICONS[props.state];
  return (
    <Glyph
      size="var(--rumo-icon-md)"
      weight="bold"
      role="img"
      aria-label={PR_NAMES[props.state]}
      data-pr-state={props.state}
    />
  );
}

function OfflineChip(props: {
  readonly machine: string;
  readonly offline: OfflineMachine;
  readonly now: number;
}): ReactNode {
  const { machine, offline, now } = props;
  const id = useId();
  const coarse = useMediaQuery(COARSE_QUERY, false, { getInitialValueInEffect: false });
  const [tapped, setTapped] = useState(false);
  const seen = offline.lastSeenAt === null ? 'never' : agoText(offline.lastSeenAt, now);
  const text = `${machine} is offline, last seen ${seen}. This task waits for it.`;
  return (
    <>
      <Tooltip
        label={text}
        multiline
        w={230}
        withArrow
        position="bottom-start"
        color="var(--rumo-text-strong)"
        events={{ hover: true, focus: true, touch: true }}
        {...(coarse ? { opened: tapped } : {})}
        styles={{
          tooltip: {
            color: 'var(--rumo-surface-raised)',
            fontSize: 'var(--rumo-text-caption)',
            fontWeight: 500,
            lineHeight: 1.4,
            boxShadow: 'var(--rumo-shadow-float)',
          },
        }}
      >
        <span
          className="rumo-card-machine"
          data-offline="true"
          tabIndex={0}
          aria-describedby={id}
          onClick={() => setTapped((open) => !open)}
          onBlur={() => setTapped(false)}
        >
          <WifiSlash size="var(--rumo-icon-sm)" weight="bold" role="img" aria-label="offline" />
          <span>{machine}</span>
        </span>
      </Tooltip>
      <VisuallyHidden id={id}>{text}</VisuallyHidden>
    </>
  );
}

function MachineChip(props: {
  readonly card: BoardCard;
  readonly offline: OfflineMachine | null;
  readonly now: number;
}): ReactNode {
  const { card, offline, now } = props;
  const { task } = card;
  const running = task.status === 'running';
  if (task.machine === null || !(running || isPinned(task))) return null;
  if (offline !== null) return <OfflineChip machine={task.machine} offline={offline} now={now} />;
  const name = running && task.lane !== null ? `${task.machine} · ${task.lane}` : task.machine;
  return (
    <span className="rumo-card-machine" title={running ? undefined : `Pinned to ${task.machine}`}>
      <Desktop size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      <span>{name}</span>
    </span>
  );
}

export function CardFace(props: CardFaceProps): ReactNode {
  const { card, now, projectName, serverName, usageHoldUntil, offline } = props;
  const { task } = card;
  const priority = priorityShown(card);
  const tags = tagsOf(card, { now, usageHoldUntil });
  const prs = prStatesOf(card);
  const time = timeOf(card, now);
  const look = STATUS_LOOKS[task.status];
  const Glyph = look.icon;
  const preview = task.status === 'needs-me' ? card.note : null;
  const pulsing = pulses(card, now);
  const whenRef = useRef<HTMLSpanElement>(null);
  useSyncedPulse(whenRef, pulsing);
  const navigate = useNavigate();
  const { onOpen } = props;
  const open = (event: MouseEvent<HTMLElement>): void => {
    if (onOpen === undefined || event.defaultPrevented) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    const inner = event.target instanceof Element ? event.target.closest(INTERACTIVE) : null;
    if (inner !== null && inner !== event.currentTarget && event.currentTarget.contains(inner)) {
      return;
    }
    onOpen();
    void navigate(`/tasks/${task.id}`);
  };

  return (
    <article
      ref={props.articleRef}
      className="rumo-card"
      data-status={task.status}
      data-open-question={task.openQuestion ? 'true' : undefined}
      data-dragging={props.dragging === true ? 'true' : undefined}
      data-lifted={props.lifted === true ? 'true' : undefined}
      onClick={open}
      {...props.articleProps}
    >
      {priority === null ? null : (
        <div className="rumo-card-top">
          <PriorityBadge priority={priority} />
        </div>
      )}
      <div className="rumo-card-title">
        {card.icon === null ? null : (
          <span className="rumo-card-emoji" role="img" aria-label={iconLabel(card.icon)}>
            <IconGlyph
              value={card.icon}
              fallback={<Smiley size="1em" weight="bold" aria-hidden="true" />}
            />
          </span>
        )}
        <Link to={`/tasks/${task.id}`} draggable={false} onClick={props.onOpen}>
          {card.title}
        </Link>
      </div>
      {tags.length === 0 ? null : (
        <div className="rumo-card-tags">
          {tags.map((tag) => (
            <Tag key={`${tag.kind}:${tag.label}`} tag={tag} />
          ))}
        </div>
      )}
      {preview === null ? null : <div className="rumo-card-preview">{preview}</div>}
      {card.context?.limit ? <ContextLine limit={card.context.limit} /> : null}
      <div className="rumo-card-meta">
        <span className="rumo-card-where">
          {projectName === null ? null : (
            <span className="rumo-card-name" title={projectName}>
              {projectName}
            </span>
          )}
          {serverName === null ? null : (
            <span className="rumo-card-name" title={serverName}>
              {serverName}
            </span>
          )}
          <MachineChip card={card} offline={offline} now={now} />
          {prs.shown.length === 0 ? null : (
            <span className="rumo-card-prs">
              {prs.shown.map((state, index) => (
                <PrIcon key={`${state}:${index}`} state={state} />
              ))}
              {prs.more === 0 ? null : <span className="rumo-card-more">+{prs.more}</span>}
            </span>
          )}
        </span>
        {time === null ? null : (
          <span
            ref={whenRef}
            className="rumo-card-when"
            data-live={task.status === 'running' ? 'true' : undefined}
            data-pulse={pulsing ? 'true' : undefined}
          >
            <Glyph
              size="var(--rumo-icon-sm)"
              weight={look.weight === 'bold' ? 'regular' : look.weight}
              aria-hidden="true"
            />
            <span className="rumo-card-when-text">{time}</span>
          </span>
        )}
      </div>
    </article>
  );
}
