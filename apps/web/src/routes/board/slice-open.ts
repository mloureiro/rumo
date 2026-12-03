import { useMediaQuery } from '@mantine/hooks';
import { useCallback, useEffect, useState, type MouseEvent } from 'react';

import { WIDTH_KEYS, type WidthKey } from './column-state.js';

export const COARSE_QUERY = '(pointer: coarse)';
const SLICE_TRACK = '[data-width="slice"]';

function sliceKeyAt(x: number, y: number): WidthKey | null {
  if (!('elementsFromPoint' in document)) return null;
  for (const element of document.elementsFromPoint(x, y)) {
    if (element.closest('[data-lifted]') !== null) continue;
    const key = element.closest<HTMLElement>(SLICE_TRACK)?.dataset['widthKey'];
    const found = WIDTH_KEYS.find((candidate) => candidate === key);
    if (found !== undefined) return found;
  }
  return null;
}

export interface SliceOpen {
  readonly isOpen: (key: WidthKey) => boolean;
  readonly tap: (key: WidthKey, event: MouseEvent) => void;
  readonly hold: (key: WidthKey, open: boolean) => void;
}

export function useSliceOpen(dragging: boolean): SliceOpen {
  const coarse = useMediaQuery(COARSE_QUERY, false, { getInitialValueInEffect: false }) ?? false;
  const [tapped, setTapped] = useState<WidthKey | null>(null);
  const [held, setHeld] = useState<WidthKey | null>(null);
  const [dragged, setDragged] = useState<WidthKey | null>(null);

  useEffect(() => {
    if (!dragging) {
      setDragged(null);
      return undefined;
    }
    const follow = (event: PointerEvent): void =>
      setDragged(sliceKeyAt(event.clientX, event.clientY));
    document.addEventListener('pointermove', follow);
    return () => document.removeEventListener('pointermove', follow);
  }, [dragging]);

  useEffect(() => {
    if (tapped === null) return undefined;
    const away = (event: PointerEvent): void => {
      const inside =
        event.target instanceof Element &&
        event.target.closest(`${SLICE_TRACK}[data-width-key="${tapped}"]`) !== null;
      if (!inside) setTapped(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [tapped]);

  const isOpen = useCallback(
    (key: WidthKey) => key === tapped || key === held || key === dragged,
    [tapped, held, dragged],
  );
  const tap = useCallback(
    (key: WidthKey, event: MouseEvent) => {
      if (!coarse || isOpen(key)) return;
      event.preventDefault();
      event.stopPropagation();
      setTapped(key);
    },
    [coarse, isOpen],
  );
  const hold = useCallback(
    (key: WidthKey, open: boolean) =>
      setHeld((current) => (open ? key : current === key ? null : current)),
    [],
  );
  return { isOpen, tap, hold };
}
