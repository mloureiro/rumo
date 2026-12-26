import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import type { ListGroupCards } from './list-groups.js';
import { GROUP_WORDS } from './list-words.js';

export const ANSWERED = 'answer';

export function movedNotice(
  groups: readonly ListGroupCards[],
  uid: string,
): { readonly card: BoardCard; readonly text: string } | null {
  const group = groups.find((entry) => entry.cards.some((card) => cardUid(card) === uid));
  const card = group?.cards.find((candidate) => cardUid(candidate) === uid);
  if (group === undefined || card === undefined || group.key === 'needs-me') return null;
  const resuming = group.key === 'todo' && card.task.next === 'resume' && group.cards[0] === card;
  const text = resuming
    ? 'moved to Todo. It is at the top of Todo, resuming.'
    : `moved to ${GROUP_WORDS[group.key].name}.`;
  return { card, text };
}
