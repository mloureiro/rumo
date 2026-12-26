import { boxLabel, boxOf, type BoxGroups } from '../board/boxes.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import type { MoveBox, MovePlan } from './drag-plan.js';
import { limitOf, stepFrom, takes, type PlanAt, type Step } from './move-steps.js';

export type PlaceMove = 'top' | 'up' | 'down' | 'bottom';

export interface PlaceEntry {
  readonly move: PlaceMove;
  readonly label: string;
  readonly plan: MovePlan | null;
  readonly reason: string | null;
}

export interface BoxEntry {
  readonly box: MoveBox;
  readonly plan: MovePlan;
}

export interface GripMenu {
  readonly head: string;
  readonly places: readonly PlaceEntry[];
  readonly boxes: readonly BoxEntry[];
  readonly reopens: boolean;
}

const DESTINATIONS: readonly MoveBox[] = [
  'proposals',
  'backlog',
  'todo',
  'needs-me',
  'done',
  'closed',
];

const ORDERED: readonly MoveBox[] = ['proposals', 'backlog', 'todo'];

function placesOf(planAt: PlanAt, current: Step, others: number): readonly PlaceEntry[] {
  const { box, index } = current.plan;
  const reached = (move: PlaceMove, label: string): PlaceEntry => {
    const direction = move === 'top' || move === 'up' ? -1 : 1;
    const plan =
      move === 'up' || move === 'down'
        ? (stepFrom(planAt, current, others, direction)?.plan ?? null)
        : planAt(box, move === 'top' ? 0 : null);
    const moves = plan?.kind === 'place' && (plan.index - index) * direction > 0;
    return {
      move,
      label,
      plan: moves ? plan : null,
      reason: moves ? null : limitOf(planAt, current, others, direction),
    };
  };
  return [
    reached('top', 'Move to top'),
    reached('up', 'Move up'),
    reached('down', 'Move down'),
    reached('bottom', 'Move to bottom'),
  ];
}

export function menuOf(card: BoardCard, planAt: PlanAt, groups: BoxGroups): GripMenu {
  const box = boxOf(card);
  if (box === 'closed') {
    return { head: boxLabel(box), places: [], boxes: [], reopens: true };
  }
  const at = groups[box].findIndex((other) => cardUid(other) === cardUid(card));
  const here = planAt(box, at);
  const places =
    ORDERED.includes(box) && here.kind === 'place'
      ? placesOf(planAt, { slot: at, plan: here }, groups[box].length - 1)
      : [];
  return {
    head: `${boxLabel(box)} · ${at + 1} of ${groups[box].length}`,
    places,
    boxes: DESTINATIONS.filter((other) => other !== box && takes(planAt, other)).map((other) => ({
      box: other,
      plan: planAt(other, 'own'),
    })),
    reopens: false,
  };
}
