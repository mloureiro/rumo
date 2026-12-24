import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DroppableContainer,
} from '@dnd-kit/core';
import type { TaskStatus } from '@rumo/contract';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';

import type { DropTarget } from './columns.js';

export const TOUCH_HOLD_MS = 250;
export const TOUCH_TOLERANCE_PX = 8;
export const MOUSE_DISTANCE_PX = 6;

const CLICK_AFTER_DROP_CAP_MS = 1000;
let releaseSwallow: (() => void) | null = null;

function swallowNextClick(): void {
  releaseSwallow?.();
  const swallow = (event: MouseEvent): void => {
    if (!(event.target instanceof Element) || event.target.closest('article') === null) return;
    event.preventDefault();
    event.stopPropagation();
    releaseSwallow?.();
  };
  const release = (): void => releaseSwallow?.();
  window.addEventListener('click', swallow, true);
  window.addEventListener('pointerdown', release, true);
  const timer = setTimeout(release, CLICK_AFTER_DROP_CAP_MS);
  releaseSwallow = () => {
    clearTimeout(timer);
    window.removeEventListener('click', swallow, true);
    window.removeEventListener('pointerdown', release, true);
    releaseSwallow = null;
  };
}

export class PointerTypeSensor extends PointerSensor {
  constructor(props: ConstructorParameters<typeof PointerSensor>[0]) {
    const touch = (props.event as PointerEvent).pointerType === 'touch';
    super({
      ...props,
      // A release can be queued right behind the move, before React has worked out what is under it.
      onMove: (coordinates) => flushSync(() => props.onMove(coordinates)),
      options: {
        ...props.options,
        activationConstraint: touch
          ? { delay: TOUCH_HOLD_MS, tolerance: TOUCH_TOLERANCE_PX }
          : { distance: MOUSE_DISTANCE_PX },
      },
    });
  }
}

const collide: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const typeOf = (hit: (typeof hits)[number]): unknown =>
    hit.data?.droppableContainer.data.current?.type;
  const stack =
    args.pointerCoordinates !== null && 'elementsFromPoint' in document
      ? document
          .elementsFromPoint(args.pointerCoordinates.x, args.pointerCoordinates.y)
          .filter((element) => element.closest('[data-lifted]') === null)
      : [];
  const track = stack
    .map((element) => element.closest('.rumo-board-track'))
    .find((found) => found !== null);
  const uncovered = (hit: (typeof hits)[number]): boolean => {
    const node = hit.data?.droppableContainer.node.current;
    return track === undefined || (node !== null && node !== undefined && track.contains(node));
  };
  const depth = (hit: (typeof hits)[number]): number => {
    const node = hit.data?.droppableContainer.node.current;
    const found =
      node === null || node === undefined ? -1 : stack.findIndex((e) => node.contains(e));
    return found < 0 ? stack.length : found;
  };
  const rank = (hit: (typeof hits)[number]): number =>
    depth(hit) * 2 + (typeOf(hit) === 'card' ? 0 : 1);
  const reachable = hits.filter(uncovered);
  const cards = reachable.filter((hit) => typeOf(hit) === 'card' && hit.id !== args.active.id);
  const columns = reachable.filter((hit) => typeOf(hit) === 'column');
  if (stack.length > 0) return [...cards, ...columns].sort((a, b) => rank(a) - rank(b));
  return cards.length > 0 ? cards : columns;
};

const pointerY = (event: DragEndEvent): number | null => {
  const origin = event.activatorEvent;
  return 'clientY' in origin && typeof origin.clientY === 'number'
    ? origin.clientY + event.delta.y
    : null;
};

// `event.over` is set in an effect, so it can still name the previous target when the release is handled.
export const releasedOver = (event: DragEndEvent): DroppableContainer | undefined =>
  event.collisions?.[0]?.data?.droppableContainer as DroppableContainer | undefined;

export function BoardDnd(props: {
  readonly onDrop: (activeId: string, target: DropTarget) => void;
  readonly onDragging?: (active: boolean) => void;
  readonly overlay: (activeId: string) => ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const dragging = useRef(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerTypeSensor));

  useEffect(() => {
    const hold = (event: TouchEvent): void => {
      if (dragging.current && event.cancelable) event.preventDefault();
    };
    window.addEventListener('touchmove', hold, { passive: false });
    return () => {
      window.removeEventListener('touchmove', hold);
      releaseSwallow?.();
    };
  }, []);

  const onDragEnd = (event: DragEndEvent): void => {
    dragging.current = false;
    setActiveId(null);
    props.onDragging?.(false);
    swallowNextClick();
    const { active } = event;
    const over = releasedOver(event);
    const data = over?.data.current as
      | { type: 'card'; status: TaskStatus; id: string }
      | { type: 'column'; status: TaskStatus }
      | undefined;
    if (over === undefined || data === undefined) return;
    if (data.type === 'column') {
      props.onDrop(String(active.id), { status: data.status, overCard: null, before: false });
      return;
    }
    const y = pointerY(event);
    const rect = over.rect.current;
    const middle = rect === null ? 0 : rect.top + rect.height / 2;
    props.onDrop(String(active.id), {
      status: data.status,
      overCard: data.id,
      before: y === null ? true : y < middle,
    });
  };

  return (
    <DndContext
      sensors={sensors}
      autoScroll={{ threshold: { x: 0, y: 0.2 } }}
      collisionDetection={collide}
      onDragStart={(event) => {
        dragging.current = true;
        setActiveId(String(event.active.id));
        props.onDragging?.(true);
      }}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        dragging.current = false;
        setActiveId(null);
        props.onDragging?.(false);
        swallowNextClick();
      }}
    >
      {props.children}
      {createPortal(
        <DragOverlay dropAnimation={null}>
          {activeId === null ? null : props.overlay(activeId)}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}

export function useCardDrag(
  id: string,
  status: TaskStatus,
  draggable: boolean,
  droppable: boolean,
) {
  const drag = useDraggable({ id, disabled: !draggable });
  const drop = useDroppable({ id, disabled: !droppable, data: { type: 'card', status, id } });
  const style: CSSProperties = {
    userSelect: draggable ? 'none' : undefined,
    WebkitTouchCallout: draggable ? 'none' : undefined,
  };
  return {
    setNodeRef: (node: HTMLElement | null) => {
      drag.setNodeRef(node);
      drop.setNodeRef(node);
    },
    listeners: draggable ? drag.listeners : undefined,
    style,
    isDragging: drag.isDragging,
    isOver: drop.isOver,
  };
}

export function useColumnDrop(status: TaskStatus, enabled: boolean, slot: string) {
  const drop = useDroppable({
    id: `column:${slot}`,
    disabled: !enabled,
    data: { type: 'column', status },
  });
  return { setNodeRef: drop.setNodeRef, isOver: drop.isOver };
}
