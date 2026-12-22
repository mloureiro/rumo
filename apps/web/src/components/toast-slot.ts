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
