import { PRIORITIES, type Priority } from './enums.js';

export const droppedPriority = (
  own: Priority,
  above: Priority | undefined,
  below: Priority | undefined,
): Priority => {
  const rank = (priority: Priority) => PRIORITIES.indexOf(priority);
  const fitsAbove = above === undefined || rank(above) <= rank(own);
  const fitsBelow = below === undefined || rank(own) <= rank(below);
  if (fitsAbove && fitsBelow) return own;
  return above ?? below ?? own;
};
