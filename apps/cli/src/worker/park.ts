import { localTime } from '../domain/time.js';
import type { WatchDef } from '../watch/store.js';

export const MIN_PARK_MS = 60_000;
export const PARK_GRACE_MS = 2 * 60_000;
export const MAX_PARK_MS = 7 * 24 * 60 * 60_000 - 60_000;

export interface Park {
  readonly text: string;
  readonly wakeAt: Date;
  readonly check: boolean;
}

export function parkPlan(defs: readonly WatchDef[], now: Date): Park {
  const deadlines = defs.map((def) => new Date(def.deadline));
  const earliest = Math.min(...deadlines.map((deadline) => deadline.getTime()));
  const wait =
    defs.length === 0
      ? MIN_PARK_MS
      : Math.min(Math.max(earliest + PARK_GRACE_MS - now.getTime(), MIN_PARK_MS), MAX_PARK_MS);
  const text =
    defs.length === 0
      ? 'Waiting for a watch event.'
      : `Waiting for watches: ${defs
          .map((def, index) => `"${def.name}" (until ${localTime(deadlines[index] as Date)})`)
          .join(', ')}.`;
  return {
    text,
    wakeAt: new Date(now.getTime() + wait),
    check: defs.some((def) => def.source.kind !== 'timer'),
  };
}
