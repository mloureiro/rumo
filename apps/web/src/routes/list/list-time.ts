import type { BoardCard } from '../../tasks/card-model.js';
import { agoText, inText, parseTime } from '../../time/format.js';
import { ageOf } from '../board/badges.js';

export function timeOf(card: BoardCard, now: number): string | null {
  const { task } = card;
  switch (task.status) {
    case 'running': {
      if (task.stopRequested === true) return 'Stopping';
      const activeAt = parseTime(task.lastActiveAt);
      return activeAt === null ? 'No activity yet' : `active ${agoText(activeAt, now)}`;
    }
    case 'todo': {
      const startsAt = parseTime(task.notBefore);
      const startsIn = startsAt === null ? null : inText(startsAt, now);
      if (startsIn !== null) return `starts ${startsIn}`;
      if (card.blockers.length > 0) return 'waits';
      return task.woken ? 'Woken' : 'queued';
    }
    case 'waiting': {
      const wakesAt = parseTime(task.wakeAt);
      const wakesIn = wakesAt === null ? null : inText(wakesAt, now);
      if (wakesIn !== null) return task.waitCheck ? `checks, wakes ${wakesIn}` : `wakes ${wakesIn}`;
      return ageOf(card, now);
    }
    default:
      return ageOf(card, now);
  }
}
