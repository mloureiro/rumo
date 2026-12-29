import { createContext, useContext } from 'react';

import type { BoardCard } from '../tasks/card-model.js';

export interface NavCounts {
  readonly needsMe: number;
  readonly proposals: number;
}

export const NO_COUNTS: NavCounts = { needsMe: 0, proposals: 0 };

export function countNav(
  cards: readonly BoardCard[] | undefined,
  projectId: string | null,
  seenKnown: boolean,
  epicId: string | null = null,
): NavCounts {
  let needsMe = 0;
  let proposals = 0;
  for (const { task } of cards ?? []) {
    if (projectId !== null && task.projectId !== projectId) continue;
    if (epicId !== null && task.epicId !== epicId) continue;
    if (task.status === 'needs-me') needsMe += 1;
    const seen = seenKnown && (task.proposalSeenAt ?? null) !== null;
    if (task.proposed && task.status === 'backlog' && !seen) proposals += 1;
  }
  return { needsMe, proposals };
}

export const spokenProposals = (count: number): string =>
  `${count} new ${count === 1 ? 'proposal' : 'proposals'}`;

export const NavCountsContext = createContext<NavCounts>(NO_COUNTS);

export const useNavCounts = (): NavCounts => useContext(NavCountsContext);

export interface BoardRead {
  readonly readAt: number;
  readonly failed: boolean;
  readonly shownAt: number;
}

export const NO_READ: BoardRead = { readAt: 0, failed: false, shownAt: 0 };

export const BoardReadContext = createContext<BoardRead>(NO_READ);

export const useBoardRead = (): BoardRead => useContext(BoardReadContext);
