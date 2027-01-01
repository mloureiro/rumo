import { PRIORITY_LABELS } from '../../components/badge-maps.js';
import { boxLabel } from '../board/boxes.js';
import type { MoveBox, MovePlan, PlacePlan, Stopped, TopPlan } from './drag-plan.js';

export const STOPPED_LINES: Readonly<Record<Stopped, string>> = {
  resumes: 'Resumes stay first',
  delayed: 'Delayed tasks stay last',
  start: 'Ordered by start time',
};

export interface MoveNames {
  readonly project: string | null;
  readonly server: string | null;
}

export interface LabelText {
  readonly tone: 'accent' | 'danger';
  readonly lines: readonly string[];
}

const placeOf = (plan: PlacePlan, names: MoveNames): string => {
  if (plan.ofProject === null) return `${plan.index + 1} of ${plan.total}`;
  const { index, total } = plan.ofProject;
  return `${index + 1} of ${total} in ${names.project ?? 'its project'}`;
};

const topLine = (plan: TopPlan, names: MoveNames): string => {
  if (!plan.writes) return 'Stays where it is';
  if (plan.box === 'closed') return 'Closes the task';
  const of = plan.index === 0 || names.server === null ? '' : ` of ${names.server}`;
  return `Newest first: it lands on top${of}`;
};

export function labelOf(
  plan: MovePlan,
  priority: PlacePlan['priority'],
  names: MoveNames,
): LabelText {
  if (plan.kind === 'refuse') return { tone: 'danger', lines: [plan.reason] };
  if (plan.kind === 'top') {
    return { tone: 'accent', lines: [`${boxLabel(plan.box)} · ${topLine(plan, names)}`] };
  }
  const verb = plan.priority === priority ? 'stays' : 'becomes';
  const line = `${placeOf(plan, names)} · ${verb} ${PRIORITY_LABELS[plan.priority]}`;
  return {
    tone: 'accent',
    lines: plan.stopped === null ? [line] : [line, STOPPED_LINES[plan.stopped]],
  };
}

export const UNTIL_UNBLOCKED = 'until what it waits for is done';

export const startedSentence = (title: string, landing: MoveBox): string =>
  landing === 'blocked'
    ? `${title} started. It is in Blocked ${UNTIL_UNBLOCKED}.`
    : `${title} started. It is in Todo.`;

export function movedSentence(
  title: string,
  plan: PlacePlan | TopPlan,
  from: { readonly box: MovePlan['box']; readonly priority: PlacePlan['priority'] },
  names: MoveNames,
  landing: MoveBox = plan.box,
): string {
  if (plan.box === 'closed') return `${title} closed.`;
  if (landing === 'blocked') return `${title} moved to Blocked ${UNTIL_UNBLOCKED}.`;
  if (plan.kind === 'top' || plan.box !== from.box) {
    return `${title} moved to ${boxLabel(plan.box)}.`;
  }
  const changed = plan.priority === from.priority ? '' : `, now ${PRIORITY_LABELS[plan.priority]}`;
  return `${title} is ${placeOf(plan, names)} in ${boxLabel(plan.box)}${changed}.`;
}
