import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { Lifted } from '../board/drag.js';
import { canDragFrom } from '../board/columns.js';
import { boxLabel, boxOf, type BoxGroups } from '../board/boxes.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import type { MoveBox, MovePlan } from './drag-plan.js';
import { useDragTarget, type DragTarget } from './use-drag-target.js';
import type { Mover } from './use-move.js';

export const STOPPED_BY_SERVER = 'It is running: wait until it reports back.';
export const GONE = 'It is no longer on this board.';

export const lostReason = (
  card: BoardCard | undefined,
  movable: readonly MoveBox[] | undefined,
): string | null => {
  if (card === undefined || card.task.closed) return GONE;
  if (!canDragFrom(card.task.status)) return STOPPED_BY_SERVER;
  const box = boxOf(card);
  return movable === undefined || movable.includes(box) ? null : `It is now in ${boxLabel(box)}.`;
};

interface Held extends Lifted {
  readonly title: string;
  readonly from: MoveBox;
}

interface Landing {
  readonly uid: string;
  readonly height: number;
  readonly plan: MovePlan;
  readonly order: string;
}

const orderOf = (boxes: BoxGroups): string =>
  Object.values(boxes)
    .map((cards) => cards.map((card) => `${cardUid(card)} ${card.task.priority}`).join())
    .join('|');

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
  readonly outsideOwnBox?: (from: MoveBox) => string;
  readonly movable?: readonly MoveBox[];
}): Lifting {
  const { cards, boxes, mover, report, clear, outsideOwnBox, movable } = options;
  const [held, setHeld] = useState<Held | null>(null);
  const tracking = useDragTarget();
  const { target, start, stop, refresh } = tracking;
  const [landing, setLanding] = useState<Landing | null>(null);
  // The list reaches its readers a task after the drop writes it, and a frame can be drawn in between.
  if (landing !== null && landing.order !== orderOf(boxes)) setLanding(null);

  const card = held === null ? undefined : cards.find((one) => cardUid(one) === held.uid);
  const planned = ((): MovePlan | null => {
    if (held === null || card === undefined || target === null) return null;
    if (outsideOwnBox !== undefined && target.box !== held.from) {
      return { kind: 'refuse', box: target.box, reason: outsideOwnBox(held.from) };
    }
    return mover.plan(card, target.box, target.rail ? 'own' : target.index, boxes);
  })();
  const plannedRef = useRef<MovePlan | null>(null);
  plannedRef.current = planned;

  const release = useCallback((): void => {
    setHeld(null);
    stop();
  }, [stop]);

  useLayoutEffect(() => refresh(), [refresh, boxes]);

  const lost = held === null ? null : lostReason(card, movable);
  useEffect(() => {
    if (lost === null || held === null) return;
    // dnd-kit has no call to end a drag, and Escape is the one way it listens for.
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true }));
    report(`Couldn't move ${held.title}. ${lost}`, held.uid);
  }, [lost, held, report]);

  return {
    uid: held?.uid ?? landing?.uid ?? null,
    height: held?.height ?? landing?.height ?? 0,
    card,
    target,
    planned: planned ?? landing?.plan ?? null,
    refresh,
    onStart: (lifted) => {
      const picked = cards.find((one) => cardUid(one) === lifted.uid);
      if (picked === undefined) return;
      clear();
      setLanding(null);
      setHeld({ ...lifted, title: picked.title, from: boxOf(picked) });
      start(lifted.uid, lifted.point);
    },
    onDrop: () => {
      const shown = plannedRef.current;
      release();
      if (shown === null || card === undefined || held === null) return;
      if (shown.kind !== 'refuse' && shown.writes) {
        setLanding({ uid: held.uid, height: held.height, plan: shown, order: orderOf(boxes) });
      }
      void mover.move(card, shown, boxes).finally(() => setLanding(null));
    },
    onCancel: release,
  };
}
