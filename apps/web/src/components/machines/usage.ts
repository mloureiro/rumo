import type { UiTaskListItem } from '@rumo/contract';

import { parseTime } from '../../time/format.js';
import { isOnline } from '../runs-on/runs-on-model.js';
import { isPinned, type PinnedTask } from './pinned-offline.js';
import type { ReportedStop } from './worker-stop.js';

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function parseUsage(text: string | null): Fields | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isFields(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const resetOf = (windows: unknown, name: unknown): number | null => {
  if (!isFields(windows) || typeof name !== 'string') return null;
  const window = windows[name];
  return isFields(window) && typeof window.resetsAt === 'string'
    ? parseTime(window.resetsAt)
    : null;
};

export function usageHolds(text: string | null): ReadonlyMap<string, number> {
  const holds = new Map<string, number>();
  const usage = parseUsage(text);
  if (usage === null || !Array.isArray(usage.reached) || !Array.isArray(usage.heldTasks)) {
    return holds;
  }
  const resets = usage.reached.map((name: unknown) => resetOf(usage.windows, name));
  if (resets.length === 0 || !resets.every((reset) => reset !== null)) return holds;
  // The CLI holds a task while any window is over its limit, so the last reset is what frees it.
  const until = Math.max(...resets);
  for (const id of usage.heldTasks) if (typeof id === 'string') holds.set(id, until);
  return holds;
}

export type HeldTask = PinnedTask & Pick<UiTaskListItem, 'id'>;

export function usageOpen(text: string | null): ReadonlySet<string> {
  const open = parseUsage(text)?.openTasks;
  return new Set(Array.isArray(open) ? open.filter((id) => typeof id === 'string') : []);
}

export interface HoldingMachine {
  readonly name: string;
  readonly heldUntil: ReadonlyMap<string, number>;
  readonly openTasks: ReadonlySet<string>;
  readonly incompatible: boolean;
  readonly lastSeenAt: number | null;
  readonly stopped: ReportedStop;
}

export function usageHoldUntil(
  task: HeldTask,
  machines: readonly HoldingMachine[],
  onlineWithinSeconds: number | null,
  now: number,
): number | null {
  const startsOn = isPinned(task)
    ? machines.filter((machine) => machine.name === task.machine)
    : machines;
  const canStartNow = startsOn.some(
    (machine) =>
      machine.openTasks.has(task.id) &&
      !machine.incompatible &&
      !machine.stopped &&
      (onlineWithinSeconds === null || isOnline(machine.lastSeenAt, onlineWithinSeconds, now)),
  );
  if (canStartNow) return null;
  const ends = startsOn
    .map((machine) => machine.heldUntil.get(task.id))
    .filter((until) => until !== undefined)
    .filter((until) => until > now);
  return ends.length === 0 ? null : Math.min(...ends);
}
