import { memo, useCallback, type ReactNode } from 'react';

import type { OfflineMachine } from '../../components/machines/index.js';
import { featuresOf, useServers } from '../../servers/index.js';
import { isUnseen } from '../list/proposal-seen.js';
import { CardFace } from './CardFace.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import { boxOf } from './boxes.js';
import { canDragFrom, canDropOn } from './columns.js';
import { useCardDrag } from './drag.js';

export interface CardViewProps {
  readonly card: BoardCard;
  readonly now: number;
  readonly projectName: string | null;
  readonly serverName: string | null;
  readonly usageHoldUntil: number | null;
  readonly offline: OfflineMachine | null;
}

export function useUnseenCard(): (card: BoardCard) => boolean {
  const { connectionOf } = useServers();
  return useCallback(
    (card) =>
      card.serverId !== undefined &&
      !card.task.closed &&
      isUnseen(card.task, featuresOf(connectionOf(card.serverId))),
    [connectionOf],
  );
}

function CardViewBase(props: CardViewProps): ReactNode {
  const { card, now, projectName, serverName, usageHoldUntil, offline } = props;
  const { active, select } = useServers();
  const { task } = card;
  const isUnseenCard = useUnseenCard();
  const box = boxOf(card);
  const movable = box !== 'proposals' && box !== 'closed';
  const drag = useCardDrag(
    cardUid(card),
    task.status,
    movable && canDragFrom(task.status),
    movable && canDropOn(task.status),
  );

  return (
    <CardFace
      card={card}
      now={now}
      projectName={projectName}
      serverName={serverName}
      usageHoldUntil={usageHoldUntil}
      offline={offline}
      unseen={isUnseenCard(card)}
      articleRef={drag.setNodeRef}
      articleProps={{ style: drag.style, ...drag.listeners }}
      dragging={drag.isDragging}
      onOpen={() => {
        if (card.serverId !== undefined && card.serverId !== active?.id) select(card.serverId);
      }}
    />
  );
}

export const CardView = memo(CardViewBase);
