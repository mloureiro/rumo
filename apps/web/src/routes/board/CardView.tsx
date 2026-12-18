import { memo, type ReactNode } from 'react';

import type { OfflineMachine } from '../../components/machines/index.js';
import { useServers } from '../../servers/index.js';
import { CardFace } from './CardFace.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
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

function CardViewBase(props: CardViewProps): ReactNode {
  const { card, now, projectName, serverName, usageHoldUntil, offline } = props;
  const { active, select } = useServers();
  const { task } = card;
  const drag = useCardDrag(
    cardUid(card),
    task.status,
    canDragFrom(task.status),
    canDropOn(task.status),
  );

  return (
    <CardFace
      card={card}
      now={now}
      projectName={projectName}
      serverName={serverName}
      usageHoldUntil={usageHoldUntil}
      offline={offline}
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
