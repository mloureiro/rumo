import {
  pointerWithin,
  useSensor,
  useSensors,
  type DndContextProps,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DroppableContainer,
} from '@dnd-kit/core';
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';

import { PointerTypeSensor } from '../board/drag.js';

class RuleSensor extends PointerTypeSensor {
  constructor(props: ConstructorParameters<typeof PointerTypeSensor>[0]) {
    super({
      ...props,
      // A release can be queued right behind the move, before React has worked out what is under it.
      onMove: (coordinates) => flushSync(() => props.onMove(coordinates)),
    });
  }
}

// `event.over` is set in an effect, so it can still name the previous target when the release is handled.
const releasedOver = (event: DragEndEvent): DroppableContainer | undefined =>
  event.collisions?.[0]?.data?.droppableContainer as DroppableContainer | undefined;

interface Held {
  readonly from: number;
  readonly at: number | null;
}

export type LandingSide = 'before' | 'after';

export interface RuleReorder {
  readonly dndProps: Omit<DndContextProps, 'children'>;
  readonly draggingUid: string | null;
  readonly pickedUid: string | null;
  landingOf(uid: string): LandingSide | null;
  onKeyDown(uid: string): (event: KeyboardEvent<HTMLElement>) => void;
  onBlur(uid: string): () => void;
  move(from: number, to: number): void;
  readonly said: string;
}

export function useRuleReorder(
  names: readonly string[],
  onMove: (from: number, to: number) => void,
): RuleReorder {
  const sensors = useSensors(useSensor(RuleSensor));
  const [pointer, setPointer] = useState<Held | null>(null);
  const [keys, setKeys] = useState<Held | null>(null);
  const [said, setSaid] = useState('');

  const say = useCallback(
    (name: string, at: number): void => setSaid(`${name} is ${at + 1} of ${names.length}.`),
    [names],
  );

  const move = useCallback(
    (from: number, to: number): void => {
      const name = names[from];
      if (name === undefined || names[to] === undefined || from === to) return;
      onMove(from, to);
      say(name, to);
    },
    [names, onMove, say],
  );

  const dndProps = useMemo(
    () => ({
      sensors,
      collisionDetection: pointerWithin,
      autoScroll: { threshold: { x: 0, y: 0.2 } },
      onDragStart: (event: DragStartEvent) =>
        setPointer({ from: Number(event.active.id), at: null }),
      onDragOver: (event: DragOverEvent) =>
        setPointer((held) =>
          held === null
            ? held
            : { from: held.from, at: event.over === null ? null : Number(event.over.id) },
        ),
      onDragEnd: (event: DragEndEvent) => {
        setPointer(null);
        const over = releasedOver(event);
        if (over !== undefined) move(Number(event.active.id), Number(over.id));
      },
      onDragCancel: () => setPointer(null),
    }),
    [sensors, move],
  );

  const onKeyDown = (uid: string) => (event: KeyboardEvent<HTMLElement>) => {
    const index = Number(uid);
    const name = names[index];
    if (name === undefined) return;
    const held = keys?.from === index ? keys : null;
    const at = held?.at ?? index;
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (event.key === ' ') {
      event.preventDefault();
      setKeys(held === null ? { from: index, at: index } : null);
      if (held === null || at === index) say(name, index);
      else move(index, at);
    } else if (held !== null && event.key === 'Escape') {
      event.preventDefault();
      setKeys(null);
      say(name, index);
    } else if (held !== null && step !== 0) {
      event.preventDefault();
      const next = Math.min(Math.max(at + step, 0), names.length - 1);
      setKeys({ from: index, at: next });
      say(name, next);
    }
  };

  const onBlur = (uid: string) => () =>
    setKeys((held) => (held?.from === Number(uid) ? null : held));

  const dragging = pointer !== null;
  useEffect(() => {
    if (!dragging) return undefined;
    const hold = (event: TouchEvent): void => {
      if (event.cancelable) event.preventDefault();
    };
    window.addEventListener('touchmove', hold, { passive: false });
    return () => window.removeEventListener('touchmove', hold);
  }, [dragging]);

  const landingOf = (uid: string): LandingSide | null => {
    const held = pointer ?? keys;
    if (held === null || held.at !== Number(uid) || held.at === held.from) return null;
    return held.at > held.from ? 'after' : 'before';
  };

  return {
    dndProps,
    draggingUid: pointer === null ? null : String(pointer.from),
    pickedUid: keys === null ? null : String(keys.from),
    landingOf,
    onKeyDown,
    onBlur,
    move,
    said,
  };
}
