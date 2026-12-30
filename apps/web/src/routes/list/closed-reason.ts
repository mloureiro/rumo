import type { BoardCard } from '../../tasks/card-model.js';

const CLOSED_BY_CLEANUP = /^Closed after \d+ days in Done\.$/;

const CLOSED_BY_FEED = /^Closed by the feed .+: the item is gone\.$/;

export function closedReasonOf({ task, note }: BoardCard): string | null {
  const last = task.lastNote;
  if (!task.closed || last === null) return null;
  const serverText = last.serverText ?? '';
  if (CLOSED_BY_CLEANUP.test(serverText)) return serverText;
  if (last.author === 'system' && note !== null && CLOSED_BY_FEED.test(note)) return note;
  return null;
}
