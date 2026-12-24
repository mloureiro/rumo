import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useSensor,
  useSensors,
  type DragStartEvent,
} from '@dnd-kit/core';
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';

import type { Point } from '../moving/index.js';

export const TOUCH_HOLD_MS = 250;
export const TOUCH_TOLERANCE_PX = 8;
export const MOUSE_DISTANCE_PX = 6;

const SCROLL_ZONE_PX = 48;
const SCROLL_STEP_PX = 10;
const FRAME_MS = 16;

// The library takes the zone as a share of the scrolling box, which is about the window.
const edgeScroll = () => ({
  acceleration: SCROLL_STEP_PX,
  interval: FRAME_MS,
  threshold: { x: SCROLL_ZONE_PX / window.innerWidth, y: SCROLL_ZONE_PX / window.innerHeight },
});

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
      // A release can be queued right behind the move that starts the drag, before React has rendered it.
      onStart: (coordinates) => flushSync(() => props.onStart(coordinates)),
      options: {
        ...props.options,
        activationConstraint: touch
          ? { delay: TOUCH_HOLD_MS, tolerance: TOUCH_TOLERANCE_PX }
          : { distance: MOUSE_DISTANCE_PX },
      },
    });
  }
}

export interface Lifted {
  readonly uid: string;
  readonly height: number;
  readonly point: Point | null;
}

const liftedOf = (event: DragStartEvent): Lifted => {
  const origin = event.activatorEvent as Partial<PointerEvent>;
  const card = origin.target instanceof Element ? origin.target.closest('[data-card]') : null;
  return {
    uid: String(event.active.id),
    height: card?.getBoundingClientRect().height ?? 0,
    point:
      typeof origin.clientX === 'number' && typeof origin.clientY === 'number'
        ? { x: origin.clientX, y: origin.clientY }
        : null,
  };
};

// WebKit lays the page out while a reordered card is still out of it, and clamps the scroll to that height.
function holdPageHeight(from: EventTarget | null): () => void {
  const page = from instanceof Element ? from.closest<HTMLElement>('main > *') : null;
  if (page === null) return () => undefined;
  page.style.minHeight = `${page.offsetHeight}px`;
  return () => {
    page.style.minHeight = '';
  };
}

export function BoardDnd(props: {
  readonly onStart: (lifted: Lifted) => void;
  readonly onDrop: () => void;
  readonly onCancel: () => void;
  readonly overlay: ReactNode;
  readonly scrolls?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const dragging = useRef(false);
  const releaseHeight = useRef<() => void>(() => undefined);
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

  const ended = (end: () => void): void => {
    dragging.current = false;
    const release = releaseHeight.current;
    requestAnimationFrame(() => requestAnimationFrame(release));
    swallowNextClick();
    end();
  };

  return (
    <DndContext
      sensors={sensors}
      autoScroll={props.scrolls === false ? false : edgeScroll()}
      onDragStart={(event) => {
        dragging.current = true;
        releaseHeight.current = holdPageHeight(event.activatorEvent.target);
        props.onStart(liftedOf(event));
      }}
      onDragEnd={() => ended(props.onDrop)}
      onDragCancel={() => ended(props.onCancel)}
    >
      {props.children}
      {createPortal(<DragOverlay dropAnimation={null}>{props.overlay}</DragOverlay>, document.body)}
    </DndContext>
  );
}

export function useCardDrag(id: string, draggable: boolean) {
  const drag = useDraggable({ id, disabled: !draggable });
  const style: CSSProperties = {
    userSelect: draggable ? 'none' : undefined,
    WebkitTouchCallout: draggable ? 'none' : undefined,
  };
  return {
    setNodeRef: drag.setNodeRef,
    listeners: draggable ? drag.listeners : undefined,
    style,
    isDragging: drag.isDragging,
  };
}
