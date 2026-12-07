import { Menu } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { memo, useCallback, useState, type ReactNode } from 'react';

import { DotsThree, Smiley, Tag } from '../../components/icons.js';
import type { OfflineMachine } from '../../components/machines/index.js';
import { useServers } from '../../servers/index.js';
import { CardEditDialog, type CardEdit, type CardEditValue } from './CardEditDialog.js';
import { CardFace } from './CardFace.js';
import { cardUid, type BoardCard } from './card-model.js';
import { canDragFrom, canDropOn } from './columns.js';
import { useCardDrag } from './drag.js';
import { COARSE_QUERY } from './slice-open.js';

export interface CardViewProps {
  readonly card: BoardCard;
  readonly now: number;
  readonly projectName: string | null;
  readonly serverName: string | null;
  readonly usageHoldUntil: number | null;
  readonly offline: OfflineMachine | null;
  readonly onEdit: (card: BoardCard, value: CardEditValue) => void;
}

function CardViewBase(props: CardViewProps): ReactNode {
  const { card, now, projectName, serverName, usageHoldUntil, offline, onEdit } = props;
  const { active, select } = useServers();
  const { task } = card;
  const drag = useCardDrag(
    cardUid(card),
    task.status,
    canDragFrom(task.status),
    canDropOn(task.status),
  );
  const coarse = useMediaQuery(COARSE_QUERY, false, { getInitialValueInEffect: false }) ?? false;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [editing, setEditing] = useState<CardEdit | null>(null);

  const save = useCallback((value: CardEditValue) => onEdit(card, value), [onEdit, card]);

  const actions = coarse ? (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <button type="button" className="rumo-card-action" aria-label="Card actions">
          <DotsThree size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
        </button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item
          leftSection={<Smiley size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          onClick={() => setEditing('icon')}
        >
          Change icon
        </Menu.Item>
        <Menu.Item
          leftSection={<Tag size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          onClick={() => setEditing('labels')}
        >
          Change labels
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  ) : (
    <div className="rumo-card-actions" data-shown={hovered || focused ? 'true' : 'false'}>
      <button
        type="button"
        className="rumo-card-action"
        aria-label="Change icon"
        onClick={() => setEditing('icon')}
      >
        <Smiley size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="rumo-card-action"
        aria-label="Change labels"
        onClick={() => setEditing('labels')}
      >
        <Tag size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <>
      <CardFace
        card={card}
        now={now}
        projectName={projectName}
        serverName={serverName}
        usageHoldUntil={usageHoldUntil}
        offline={offline}
        actions={actions}
        articleRef={drag.setNodeRef}
        articleProps={{
          style: drag.style,
          onMouseEnter: () => setHovered(true),
          onMouseLeave: () => setHovered(false),
          onFocusCapture: () => setFocused(true),
          onBlurCapture: () => setFocused(false),
          ...drag.listeners,
        }}
        dragging={drag.isDragging}
        onOpen={() => {
          if (card.serverId !== undefined && card.serverId !== active?.id) select(card.serverId);
        }}
      />
      <CardEditDialog card={card} edit={editing} onClose={() => setEditing(null)} onSave={save} />
    </>
  );
}

export const CardView = memo(CardViewBase);
