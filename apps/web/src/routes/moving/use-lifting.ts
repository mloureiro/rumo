import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { Lifted } from '../board/drag.js';
import { canDragFrom } from '../board/columns.js';
import { boxOf, type BoxGroups } from '../board/boxes.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import type { MoveBox, MovePlan } from './drag-plan.js';
import { useDragTarget, type DragTarget } from './use-drag-target.js';
import type { Mover } from './use-move.js';

const STOPPED_BY_SERVER = 'It is running: wait until it reports back.';
const GONE = 'It is no longer on this board.';

interface Held extends Lifted {
  readonly title: string;
  readonly from: MoveBox;
}

export interface Lifting {
  readonly uid: string | null;
  readonly height: number;
  readonly card: BoardCard | undefined;
  readonly target: DragTarget | null;
  readonly planned: MovePlan | null;
  refresh(): void;
  onStart(lifted: Lifted): void;
  onDrop(): void;
  onCancel(): void;
}

export function useLifting(options: {
  readonly cards: readonly BoardCard[];
  readonly boxes: BoxGroups;
  readonly mover: Mover;
  readonly report: (sentence: string, uid: string) => void;
  readonly clear: () => void;
  readonly ownBoxOnly?: boolean;
}): Lifting {
  const { cards, boxes, mover, report, clear, ownBoxOnly = false } = options;
  const [held, setHeld] = useState<Held | null>(null);
  const tracking = useDragTarget();
  const { target, start, stop, refresh } = tracking;

  const card = held === null ? undefined : cards.find((one) => cardUid(one) === held.uid);
  const planned =
    card === undefined || target === null || (ownBoxOnly && target.box !== held?.from)
      ? null
      : mover.plan(card, target.box, target.index, boxes);
  const plannedRef = useRef<MovePlan | null>(null);
  plannedRef.current = planned;

  const release = useCallback((): void => {
    setHeld(null);
    stop();
  }, [stop]);

  useLayoutEffect(() => refresh(), [refresh, boxes]);

  const lost =
    held === null
      ? null
      : card === undefined || card.task.closed
        ? GONE
        : canDragFrom(card.task.status)
          ? null
          : STOPPED_BY_SERVER;
  useEffect(() => {
    if (lost === null || held === null) return;
    // dnd-kit has no call to end a drag, and Escape is the one way it listens for.
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true }));
    report(`Couldn't move ${held.title}. ${lost}`, held.uid);
  }, [lost, held, report]);

  return {
    uid: held?.uid ?? null,
    height: held?.height ?? 0,
    card,
    target,
    planned,
    refresh,
    onStart: (lifted) => {
      const picked = cards.find((one) => cardUid(one) === lifted.uid);
      if (picked === undefined) return;
      clear();
      setHeld({ ...lifted, title: picked.title, from: boxOf(picked) });
      start(lifted.uid, lifted.point);
    },
    onDrop: () => {
      const shown = plannedRef.current;
      release();
      if (shown !== null && card !== undefined) void mover.move(card, shown, boxes);
    },
    onCancel: release,
  };
}
