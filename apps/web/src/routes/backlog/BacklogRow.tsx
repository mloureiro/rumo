import { useDraggable, useDroppable } from '@dnd-kit/core';
import { Button } from '@mantine/core';
import type { KeyboardEventHandler, ReactNode, Ref } from 'react';

import { Circle, DotsSixVertical } from '../../components/icons.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import './backlog.css';
import type { LandingSide } from './backlog-reorder.js';
import { RowTitle, ageOf } from './RowTitle.js';

interface FaceProps {
  readonly card: BoardCard;
  readonly phone: boolean;
  readonly now: number;
  readonly where: string | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onMoveToTodo: () => void;
  readonly handle: ReactNode;
  readonly rowRef?: Ref<HTMLLIElement>;
  readonly landing?: LandingSide | null;
  readonly dragging?: boolean;
  readonly picked?: boolean;
  readonly lifted?: boolean;
}

export function BacklogRowFace(props: FaceProps): ReactNode {
  const { card, phone, now, where, busy, error } = props;
  const age = ageOf(card, now, false);
  return (
    <li
      ref={props.rowRef}
      className="rumo-backlog-row"
      data-kind="parked"
      aria-label={card.title}
      data-phone={phone ? 'true' : undefined}
      data-where={where === null ? undefined : 'true'}
      data-landing={props.landing ?? undefined}
      data-dragging={props.dragging === true ? 'true' : undefined}
      data-picked={props.picked === true ? 'true' : undefined}
      data-lifted={props.lifted === true ? 'true' : undefined}
    >
      <div className="rumo-backlog-grid">
        {props.handle}
        <RowTitle card={card} badgeFirst />
        <div className="rumo-backlog-meta">
          {where === null ? null : <span className="rumo-backlog-where">{where}</span>}
          {age === '' ? null : <span className="rumo-backlog-age">{age}</span>}
        </div>
        <div className="rumo-backlog-actions">
          <Button
            variant="default"
            leftSection={<Circle size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            data-action="move"
            disabled={busy}
            onClick={props.onMoveToTodo}
          >
            Move to Todo
          </Button>
        </div>
      </div>
      {error === null ? null : (
        <p className="rumo-backlog-error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

export function StaticHandle(): ReactNode {
  return (
    <span className="rumo-backlog-handle" aria-hidden="true">
      <DotsSixVertical size="var(--rumo-icon-md)" weight="bold" />
    </span>
  );
}

export function BacklogRow(
  props: Omit<FaceProps, 'handle' | 'rowRef' | 'dragging' | 'lifted'> & {
    readonly onKeyDown: KeyboardEventHandler<HTMLElement>;
    readonly onBlur: () => void;
  },
): ReactNode {
  const { onKeyDown, onBlur, ...face } = props;
  const uid = cardUid(face.card);
  const drag = useDraggable({ id: uid });
  const drop = useDroppable({ id: uid });
  return (
    <BacklogRowFace
      {...face}
      dragging={drag.isDragging}
      rowRef={(node) => {
        drag.setNodeRef(node);
        drop.setNodeRef(node);
      }}
      handle={
        <button
          type="button"
          ref={drag.setActivatorNodeRef}
          className="rumo-backlog-handle"
          aria-label={`Reorder ${face.card.title}`}
          aria-pressed={face.picked === true}
          onKeyDown={onKeyDown}
          onBlur={onBlur}
          {...drag.listeners}
        >
          <DotsSixVertical size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
        </button>
      }
    />
  );
}
