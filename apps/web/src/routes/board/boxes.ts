import { TASK_STATUSES, type TaskStatus } from '@rumo/contract';

import { STATUS_LOOKS, type BadgeLook } from '../../components/badge-maps.js';
import { Sparkle } from '../../components/icons.js';
import { isOpenProposal, type BoardCard } from '../../tasks/card-model.js';

export type BoardBox = 'proposals' | TaskStatus | 'closed';

export type BoxGroups = Readonly<Record<BoardBox, readonly BoardCard[]>>;

export const BOARD_TRACKS: readonly (readonly BoardBox[])[] = [
  ['proposals', 'backlog'],
  ['todo'],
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
  'proposals',
  'backlog',
  'done',
  'closed',
];

export const boxOf = (card: BoardCard): BoardBox => {
  if (card.task.closed) return 'closed';
  return isOpenProposal(card.task) ? 'proposals' : card.task.status;
};

export function groupByBox(cards: readonly BoardCard[]): Record<BoardBox, BoardCard[]> {
  const boxes: readonly BoardBox[] = ['proposals', ...TASK_STATUSES, 'closed'];
  const groups = Object.fromEntries(boxes.map((box) => [box, []])) as unknown as Record<
    BoardBox,
    BoardCard[]
  >;
  for (const card of cards) groups[boxOf(card)].push(card);
  return groups;
}

export function withoutIdleWaiting(
  tracks: readonly (readonly BoardBox[])[],
  groups: BoxGroups,
): (readonly BoardBox[])[] {
  return tracks.map((track) =>
    track.filter((box) => box !== 'waiting' || groups.waiting.length > 0),
  );
}

type BoxLook = Pick<BadgeLook, 'label' | 'icon' | 'weight'>;

export const BOX_LOOKS: Readonly<Record<BoardBox, BoxLook>> = {
  ...STATUS_LOOKS,
  proposals: { label: 'Proposals', icon: Sparkle, weight: 'fill' },
};

export const boxLabel = (box: BoardBox): string => BOX_LOOKS[box].label;

export const EMPTY_LINES: Readonly<Record<BoardBox, string>> = {
  proposals: "No proposals. An agent's follow-up tasks land here.",
  backlog: 'No tasks.',
  todo: 'No tasks.',
  running: 'No agent is running. A task starts here when a worker takes it.',
  waiting: 'No tasks.',
  'needs-me': 'Nothing needs you. A task lands here when its agent finishes or asks a question.',
  done: 'Finished tasks land here.',
  closed: 'There are no closed tasks.',
};
