import { PRIORITY_LABELS } from '../../components/badge-maps.js';
import { boxLabel } from '../board/boxes.js';
import type { DropAt, MoveBox, MovePlan, PlacePlan } from './drag-plan.js';
import { labelOf, STOPPED_LINES, type MoveNames } from './move-words.js';

export type PlanAt = (box: MoveBox, index: DropAt) => MovePlan;

export type Direction = -1 | 1;

export interface Step {
  readonly slot: number;
  readonly plan: PlacePlan;
}

export function stepFrom(
  planAt: PlanAt,
  current: Step,
  others: number,
  direction: Direction,
): Step | null {
  const { box, index } = current.plan;
  for (let slot = current.slot + direction; slot >= 0 && slot <= others; slot += direction) {
    const plan = planAt(box, slot);
    if (plan.kind === 'place' && (plan.index - index) * direction > 0) return { slot, plan };
  }
  return null;
}

export function limitOf(
  planAt: PlanAt,
  current: Step,
  others: number,
  direction: Direction,
): string {
  const slot = current.slot + direction;
  const probe = slot >= 0 && slot <= others ? planAt(current.plan.box, slot) : null;
  if (probe?.kind === 'place' && probe.stopped !== null) return STOPPED_LINES[probe.stopped];
  const end = direction < 0 ? 'top' : 'bottom';
  return `Already at the ${end} of ${boxLabel(current.plan.box)}`;
}

export const takes = (planAt: PlanAt, box: MoveBox): boolean =>
  planAt(box, 'own').kind !== 'refuse';

export function boxBeside(
  planAt: PlanAt,
  order: readonly MoveBox[],
  box: MoveBox,
  direction: Direction,
): MoveBox | null {
  for (let at = order.indexOf(box) + direction; at >= 0 && at < order.length; at += direction) {
    const next = order[at] as MoveBox;
    if (takes(planAt, next)) return next;
  }
  return null;
}

export function describePlan(plan: MovePlan, priority: PlacePlan['priority'], names: MoveNames) {
  const lines = labelOf(plan, priority, names).lines.join('. ');
  return plan.kind === 'place' ? `${boxLabel(plan.box)}: ${lines}.` : `${lines}.`;
}

export const hintOf = (plan: MovePlan): string => {
  const moves = plan.kind === 'place' ? [`↑ ↓ move within ${PRIORITY_LABELS[plan.priority]}`] : [];
  return [...moves, 'Space drops', 'Esc cancels'].join(' · ');
};
