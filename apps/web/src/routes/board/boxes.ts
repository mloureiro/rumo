import { STATUS_LOOKS, type BadgeLook } from '../../components/badge-maps.js';
import { Prohibit, Sparkle } from '../../components/icons.js';
import type { MoveBox } from '../moving/drag-plan.js';
import { isBlocked, isOpenProposal, type BoardCard } from '../../tasks/card-model.js';

export type BoardBox = MoveBox;

export type BoxGroups = Readonly<Record<BoardBox, readonly BoardCard[]>>;

export const BOARD_TRACKS: readonly (readonly BoardBox[])[] = [
  ['proposals', 'backlog'],
  ['todo', 'blocked'],
  ['running', 'waiting'],
  ['needs-me'],
  ['done'],
  ['closed'],
];

export const PHONE_SECTIONS: readonly BoardBox[] = [
  'needs-me',
  'running',
  'waiting',
  'todo',
  'blocked',
  'proposals',
  'backlog',
  'done',
  'closed',
];

export const boxOf = (card: BoardCard): BoardBox => {
  if (card.task.closed) return 'closed';
  if (isOpenProposal(card.task)) return 'proposals';
  return isBlocked(card) ? 'blocked' : card.task.status;
};

export const todoLandingOf = (card: BoardCard): BoardBox =>
  boxOf({ ...card, task: { ...card.task, status: 'todo', closed: false } });

export function groupByBox(cards: readonly BoardCard[]): Record<BoardBox, BoardCard[]> {
  const groups: Record<BoardBox, BoardCard[]> = {
    proposals: [],
    backlog: [],
    todo: [],
    blocked: [],
    running: [],
    waiting: [],
    'needs-me': [],
    done: [],
    closed: [],
  };
  for (const card of cards) groups[boxOf(card)].push(card);
  return groups;
}

const HIDDEN_WHEN_EMPTY: readonly BoardBox[] = ['waiting', 'blocked'];

export function withoutIdleBoxes(
  tracks: readonly (readonly BoardBox[])[],
  groups: BoxGroups,
): (readonly BoardBox[])[] {
  return tracks.map((track) =>
    track.filter((box) => !HIDDEN_WHEN_EMPTY.includes(box) || groups[box].length > 0),
  );
}

type BoxLook = Pick<BadgeLook, 'label' | 'icon' | 'weight'>;

export const BOX_LOOKS: Readonly<Record<BoardBox, BoxLook>> = {
  ...STATUS_LOOKS,
  proposals: { label: 'Proposals', icon: Sparkle, weight: 'fill' },
  blocked: { label: 'Blocked', icon: Prohibit, weight: 'bold' },
};

export const boxLabel = (box: BoardBox): string => BOX_LOOKS[box].label;

export const EMPTY_LINES: Readonly<Record<BoardBox, string>> = {
  proposals: "No proposals. An agent's follow-up tasks land here.",
  backlog: 'No tasks.',
  todo: 'No tasks.',
  blocked: 'No task waits for another.',
  running: 'No agent is running. A task starts here when a worker takes it.',
  waiting: 'No tasks.',
  'needs-me': 'Nothing needs you. A task lands here when its agent finishes or asks a question.',
  done: 'Finished tasks land here.',
  closed: 'There are no closed tasks.',
};
