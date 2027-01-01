import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';

import { boxLabel, boxOf, type BoxGroups } from '../board/boxes.js';
import { canDragFrom } from '../board/columns.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import type { DropAt, MoveBox, MovePlan } from './drag-plan.js';
import {
  boxBeside,
  describePlan,
  limitOf,
  stepFrom,
  type Direction,
  type PlanAt,
} from './move-steps.js';
import type { CardControl, KeptFocus } from './use-keep-focus.js';
import { lostReason } from './use-lifting.js';
import type { Mover } from './use-move.js';

interface Held {
  readonly uid: string;
  readonly title: string;
  readonly from: MoveBox;
  readonly box: MoveBox;
  readonly slot: DropAt;
  readonly height: number;
  readonly control: CardControl;
}

export interface KeyboardOptions {
  readonly cards: readonly BoardCard[];
  readonly boxes: BoxGroups;
  readonly mover: Mover;
  readonly order: readonly MoveBox[];
  readonly focus: KeptFocus;
  readonly report: (sentence: string, uid: string) => void;
  readonly clear: () => void;
  readonly outsideOwnBox?: (from: MoveBox) => string;
  readonly movable?: readonly MoveBox[];
}

export interface KeyboardMove {
  readonly uid: string | null;
  readonly card: BoardCard | undefined;
  readonly height: number;
  readonly planned: MovePlan | null;
  planAt(card: BoardCard): PlanAt;
  nextTo(card: BoardCard): string | null;
  onKeyDown(card: BoardCard, event: KeyboardEvent<HTMLElement>): void;
  onBlur(card: BoardCard): void;
  cancel(): void;
}

const NO_PLACES_IN_BLOCKED = 'Blocked has no places to move to.';

const controlUnder = (target: EventTarget): CardControl | null => {
  const found = target instanceof Element ? target.closest('[data-move-focus]') : null;
  const control = found?.getAttribute('data-move-focus');
  return control === 'grip' || control === 'title' ? control : null;
};

const ARROWS: Readonly<Record<string, readonly ['slot' | 'box', Direction]>> = {
  ArrowUp: ['slot', -1],
  ArrowDown: ['slot', 1],
  ArrowLeft: ['box', -1],
  ArrowRight: ['box', 1],
};

export function useKeyboardMove(options: KeyboardOptions): KeyboardMove {
  const { cards, boxes, mover, order, focus, report, clear, outsideOwnBox, movable } = options;
  const announced = useRef('');
  const [held, setHeld] = useState<Held | null>(null);
  const holding = useRef<Held | null>(null);
  const hold = useCallback((next: Held | null): void => {
    holding.current = next;
    setHeld(next);
  }, []);

  const card = held === null ? undefined : cards.find((one) => cardUid(one) === held.uid);

  const planAt = useCallback(
    (moving: BoardCard): PlanAt =>
      (box, index) =>
        outsideOwnBox !== undefined && box !== boxOf(moving)
          ? { kind: 'refuse', box, reason: outsideOwnBox(boxOf(moving)) }
          : mover.plan(moving, box, index, boxes),
    [mover, boxes, outsideOwnBox],
  );

  const planned = held === null || card === undefined ? null : planAt(card)(held.box, held.slot);

  const describe = (moving: BoardCard, plan: MovePlan): string =>
    describePlan(plan, moving.task.priority, mover.namesFor(moving));

  const positionIn = (moving: BoardCard, box: MoveBox): number =>
    boxes[box].findIndex((other) => cardUid(other) === cardUid(moving));

  const describeAt = (moving: BoardCard, box: MoveBox, slot: DropAt): string =>
    box === 'blocked'
      ? `${boxLabel(box)}: ${positionIn(moving, box) + 1} of ${boxes[box].length}.`
      : describe(moving, planAt(moving)(box, slot));

  const nextTo = (moving: BoardCard): string | null => {
    const box = boxOf(moving);
    const at = positionIn(moving, box);
    const near = boxes[box][at + 1] ?? boxes[box][at - 1];
    return near === undefined ? null : cardUid(near);
  };

  const cancel = (): void => {
    const current = holding.current;
    if (current === null) return;
    hold(null);
    focus.release();
    mover.say(`Move cancelled. ${current.title} is where it was.`);
  };

  const lift = (moving: BoardCard, control: CardControl, element: HTMLElement): void => {
    clear();
    const uid = cardUid(moving);
    const from = boxOf(moving);
    const slot = positionIn(moving, from);
    hold({
      uid,
      title: moving.title,
      from,
      box: from,
      slot,
      height: element.getBoundingClientRect().height,
      control,
    });
    focus.keep({ uid, control, next: nextTo(moving), box: from });
    announced.current = describeAt(moving, from, slot);
    mover.say(`${moving.title} lifted. ${announced.current}`);
  };

  const drop = (moving: BoardCard, current: Held): void => {
    const plan = planAt(moving)(current.box, current.slot);
    hold(null);
    if (plan.kind === 'refuse' || !plan.writes) {
      mover.say(`${current.title} dropped where it was.`);
      return;
    }
    focus.keep({
      uid: current.uid,
      control: current.control,
      next: nextTo(moving),
      box: current.from,
    });
    void mover.move(moving, plan, boxes);
  };

  const showAt = (moving: BoardCard, box: MoveBox, slot: DropAt): void => {
    const current = holding.current;
    if (current === null) return;
    hold({ ...current, box, slot });
    announced.current = describeAt(moving, box, slot);
    mover.say(announced.current);
  };

  const stepSlot = (moving: BoardCard, current: Held, direction: Direction): void => {
    const at = planAt(moving);
    const plan = at(current.box, current.slot);
    if (plan.kind !== 'place') {
      mover.say(current.box === 'blocked' ? NO_PLACES_IN_BLOCKED : describe(moving, plan));
      return;
    }
    const here = { slot: current.slot === 'own' ? plan.index : (current.slot ?? plan.index), plan };
    const others = boxes[current.box].filter((other) => cardUid(other) !== current.uid).length;
    const step = stepFrom(at, here, others, direction);
    if (step === null) mover.say(`${limitOf(at, here, others, direction)}.`);
    else showAt(moving, current.box, step.slot);
  };

  const stepBox = (moving: BoardCard, current: Held, direction: Direction): void => {
    const next = boxBeside(planAt(moving), order, current.box, direction);
    if (next !== null) {
      showAt(moving, next, next === current.from ? positionIn(moving, next) : 'own');
      return;
    }
    mover.say(outsideOwnBox?.(current.from) ?? 'No other column takes it that way.');
  };

  const onKeyDown = (moving: BoardCard, event: KeyboardEvent<HTMLElement>): void => {
    const control = controlUnder(event.target);
    if (control === null || event.metaKey || event.ctrlKey || event.altKey) return;
    const current = holding.current?.uid === cardUid(moving) ? holding.current : null;
    const arrow = ARROWS[event.key];
    const handled =
      event.key === ' ' || (current !== null && (arrow || ['Enter', 'Escape'].includes(event.key)));
    if (!handled) return;
    event.preventDefault();
    event.stopPropagation();
    if (current === null) {
      cancel();
      if (!event.repeat && !moving.task.closed && canDragFrom(moving.task.status)) {
        lift(moving, control, event.currentTarget);
      }
      return;
    }
    if (event.key === 'Escape') cancel();
    else if (arrow !== undefined) {
      const [kind, direction] = arrow;
      if (kind === 'slot') stepSlot(moving, current, direction);
      else stepBox(moving, current, direction);
    } else if (!event.repeat) drop(moving, current);
  };

  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;

  const onBlur = useCallback((moving: BoardCard): void => {
    const uid = cardUid(moving);
    if (holding.current?.uid !== uid) return;
    // A card put in a new place blurs before the focus is given back to it.
    setTimeout(() => {
      const on = document.activeElement?.closest<HTMLElement>('[data-card]')?.dataset['card'];
      if (holding.current?.uid === uid && on !== uid) cancelRef.current();
    });
  }, []);

  const lost = held === null ? null : lostReason(card, movable);
  useEffect(() => {
    if (lost === null || held === null) return;
    hold(null);
    report(`Couldn't move ${held.title}. ${lost}`, held.uid);
  }, [lost, held, hold, report]);

  const shown =
    lost !== null || card === undefined || held === null
      ? null
      : describeAt(card, held.box, held.slot);
  const { say } = mover;
  useEffect(() => {
    if (shown === null || shown === announced.current) return;
    announced.current = shown;
    say(shown);
  }, [shown, say]);

  return {
    uid: held?.uid ?? null,
    card,
    height: held?.height ?? 0,
    planned,
    planAt,
    nextTo,
    onKeyDown,
    onBlur,
    cancel,
  };
}
