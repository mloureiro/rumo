import type { TaskStatus } from '@rumo/contract';

import { type BoardCard } from '../../tasks/card-model.js';

export const DROP_STATUSES: readonly TaskStatus[] = ['backlog', 'todo', 'needs-me', 'done'];
export const DRAG_STATUSES: readonly TaskStatus[] = DROP_STATUSES;

export const canDropOn = (status: TaskStatus): boolean => DROP_STATUSES.includes(status);
export const canDragFrom = (status: TaskStatus): boolean => DRAG_STATUSES.includes(status);

export interface MoveRequest {
  readonly id: string;
  readonly status: TaskStatus;
  readonly beforeId?: string;
  readonly afterId?: string;
}

export function applyMove(cards: readonly BoardCard[], move: MoveRequest): BoardCard[] {
  const moving = cards.find((card) => card.task.id === move.id);
  if (moving === undefined) return [...cards];
  const moved: BoardCard = { ...moving, task: { ...moving.task, status: move.status } };
  const rest = cards.filter((card) => card.task.id !== move.id);
  const anchor = move.beforeId ?? move.afterId;
  const at = rest.findIndex((card) => card.task.id === anchor);
  if (at < 0) return [...rest, moved];
  rest.splice(move.beforeId === undefined ? at + 1 : at, 0, moved);
  return rest;
}
