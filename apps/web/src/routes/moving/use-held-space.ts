import { useState } from 'react';

import type { MoveBox } from './drag-plan.js';

export interface Space {
  readonly box: MoveBox;
  readonly index: number;
}

export interface HeldSpace extends Space {
  readonly empty: boolean;
}

// Taking the space away for a refusal would move the boxes under a still pointer, so it stays, empty.
export function useHeldSpace(dragged: boolean, wanted: Space | null): HeldSpace | null {
  const [last, setLast] = useState<Space | null>(null);
  if (!dragged) {
    if (last !== null) setLast(null);
    return null;
  }
  if (wanted !== null) {
    const { box, index } = wanted;
    if (last?.box !== box || last.index !== index) setLast({ box, index });
    return { box, index, empty: false };
  }
  return last === null ? null : { ...last, empty: true };
}
