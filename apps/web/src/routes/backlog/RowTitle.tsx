import { useCallback, type ReactNode } from 'react';
import { Link } from 'react-router';

import { iconLabel } from '../../components/icon-label.js';
import { Smiley } from '../../components/icons.js';
import { IconGlyph } from '../../components/IconGlyph.js';
import { PriorityBadge } from '../../components/PriorityBadge.js';
import { useServers } from '../../servers/index.js';
import { priorityShown, waitsTagOf } from '../board/badges.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { agoText, parseTime, spanText } from '../../time/format.js';
import { Tag } from '../board/Tag.js';

export function useOpenOnServer(card: BoardCard): () => void {
  const { active, select } = useServers();
  const { serverId } = card;
  return useCallback(() => {
    if (serverId !== undefined && serverId !== active?.id) select(serverId);
  }, [serverId, active?.id, select]);
}

export function ageOf(card: BoardCard, now: number, ago: boolean): string {
  const at = parseTime(card.task.createdAt);
  if (at === null) return '';
  return ago ? agoText(at, now) : spanText(Math.max(0, now - at));
}

export function RowTitle(props: {
  readonly card: BoardCard;
  readonly unseen?: boolean;
  readonly dot?: boolean;
  readonly badgeFirst: boolean;
}): ReactNode {
  const { card, unseen, dot, badgeFirst } = props;
  const priority = priorityShown(card);
  const waits = waitsTagOf(card);
  const onOpen = useOpenOnServer(card);
  const badge = priority === null ? null : <PriorityBadge priority={priority} />;
  return (
    <div className="rumo-backlog-title">
      {badgeFirst ? badge : null}
      <span className="rumo-backlog-name">
        {dot === true ? <span className="rumo-backlog-dot" aria-hidden="true" /> : null}
        {card.icon === null ? null : (
          <span className="rumo-backlog-emoji" role="img" aria-label={iconLabel(card.icon)}>
            <IconGlyph
              value={card.icon}
              fallback={<Smiley size="1em" weight="bold" aria-hidden="true" />}
            />
          </span>
        )}
        <Link
          to={`/tasks/${card.task.id}`}
          onClick={onOpen}
          data-unseen={unseen === true ? 'true' : undefined}
        >
          {card.title}
        </Link>
      </span>
      {badgeFirst ? null : badge}
      {waits === null ? null : <Tag tag={waits} />}
    </div>
  );
}
