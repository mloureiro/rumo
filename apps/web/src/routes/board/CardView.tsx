import { memo, useCallback, useContext, type ReactNode } from 'react';

import type { OfflineMachine } from '../../components/machines/index.js';
import { featuresOf, useServers } from '../../servers/index.js';
import { StaticLabel } from '../moving/DropPlace.js';
import { CardControlsContext } from '../moving/move-context.js';
import { MoveGrip } from '../moving/MoveGrip.js';
import type { LabelText } from '../moving/move-words.js';
import { isUnseen } from '../list/proposal-seen.js';
import { CardFace } from './CardFace.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import { boxOf } from './boxes.js';
import { canDragFrom } from './columns.js';
import { useCardDrag } from './drag.js';

export interface CardViewProps {
  readonly card: BoardCard;
  readonly now: number;
  readonly projectName: string | null;
  readonly serverName: string | null;
  readonly usageHoldUntil: number | null;
  readonly offline: OfflineMachine | null;
  readonly away?: boolean;
  readonly picked?: boolean;
  readonly note?: LabelText | null;
  readonly error?: string | null;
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
  const drag = useCardDrag(cardUid(card), box !== 'closed' && canDragFrom(task.status));
  const controls = useContext(CardControlsContext);
  const movable = box === 'closed' || canDragFrom(task.status);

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
      articleProps={{ style: drag.style, ...drag.listeners, ...controls?.keysFor(card) }}
      grip={movable ? <MoveGrip card={card} picked={props.picked === true} /> : null}
      note={props.note ? <StaticLabel label={props.note} /> : null}
      picked={props.picked === true}
      dragging={drag.isDragging}
      away={props.away === true}
      error={props.error ?? null}
      onOpen={() => {
        if (card.serverId !== undefined && card.serverId !== active?.id) select(card.serverId);
      }}
    />
  );
}

export const CardView = memo(CardViewBase);
