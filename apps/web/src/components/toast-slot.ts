export type Slot = 'top' | 'bottom';

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface SlotChoice {
  readonly defaultSlot: Slot;
  readonly boxes: Readonly<Record<Slot, Box>>;
  readonly lines: readonly Box[];
  readonly otherFree: boolean;
  readonly distance: number;
}

const comesWithin = (box: Box, lines: readonly Box[], distance: number): boolean =>
  lines.some(
    (line) =>
      box.left < line.right &&
      line.left < box.right &&
      box.top < line.bottom + distance &&
      line.top - distance < box.bottom,
  );

export const chooseSlot = (choice: SlotChoice): Slot => {
  const { defaultSlot, boxes, lines, otherFree, distance } = choice;
  const other: Slot = defaultSlot === 'top' ? 'bottom' : 'top';
  if (
    otherFree &&
    comesWithin(boxes[defaultSlot], lines, distance) &&
    !comesWithin(boxes[other], lines, distance)
  ) {
    return other;
  }
  return defaultSlot;
};

export interface PanelSlotChoice {
  readonly defaultSlot: Slot;
  readonly boxes: Readonly<Record<Slot, Box>>;
  readonly errors: readonly Box[];
  readonly bar: readonly Box[];
}

export const chooseSlotOverPanel = (choice: PanelSlotChoice): Slot | 'under-error' => {
  const { defaultSlot, boxes, errors, bar } = choice;
  const failing = errors.length > 0;
  const wanted: Slot = failing ? 'top' : defaultSlot;
  const other: Slot = wanted === 'top' ? 'bottom' : 'top';
  if (!comesWithin(boxes[wanted], failing ? errors : bar, 0)) return wanted;
  if (!comesWithin(boxes[other], [...errors, ...bar], 0)) return other;
  return failing ? 'under-error' : wanted;
};
