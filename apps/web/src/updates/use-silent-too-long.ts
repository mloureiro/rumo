import { isNotAnswering, useServers } from '../servers/index.js';
import { useNow } from '../time/clock.js';
import { SILENT_TOO_LONG_MS } from './update-model.js';

const IDLE_TICK_MS = 60 * 60 * 1000;

// The shell and the Updates page both judge by this, so that one cannot wait while the other gave up.
export function useSilentTooLong(serverId: string | null, readAt: number): boolean {
  const { connectionOf, lastAnswerAt } = useServers();
  // With no server to judge there is nothing to count, so the clock barely ticks.
  const now = useNow(serverId === null ? IDLE_TICK_MS : 1_000);
  if (serverId === null) return false;
  const view = connectionOf(serverId);
  const answeredAt = view !== undefined && isNotAnswering(view) ? (lastAnswerAt(serverId) ?? 0) : 0;
  return now - Math.max(readAt, answeredAt) > SILENT_TOO_LONG_MS;
}
