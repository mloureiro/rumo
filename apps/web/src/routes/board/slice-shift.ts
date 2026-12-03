import { useLayoutEffect, type RefObject } from 'react';

import { TRACK_FR } from './column-state.js';

export interface SliceGeometry {
  readonly openWidth: number;
  readonly sliceWidth: number;
  readonly offsetLeft: number;
}

export const sliceShift = ({ openWidth, sliceWidth, offsetLeft }: SliceGeometry): number =>
  Math.max(0, Math.min(openWidth - sliceWidth, offsetLeft));

const FULL_OVER_SLICE = TRACK_FR.full / TRACK_FR.slice;

export function useSliceShift(boardRef: RefObject<HTMLElement | null>, layout: string): void {
  useLayoutEffect(() => {
    const board = boardRef.current;
    if (board === null) return undefined;
    const measure = (): void => {
      for (const track of Array.from(board.children)) {
        if (!(track instanceof HTMLElement) || track.dataset['width'] !== 'slice') continue;
        const sliceWidth = track.offsetWidth;
        const openWidth = Math.min(sliceWidth * FULL_OVER_SLICE, board.clientWidth);
        const shift = sliceShift({ openWidth, sliceWidth, offsetLeft: track.offsetLeft });
        track.style.setProperty('--slice-shift', `${shift}px`);
        track.style.setProperty('--open-width', `${openWidth}px`);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    return () => observer.disconnect();
  }, [boardRef, layout]);
}
