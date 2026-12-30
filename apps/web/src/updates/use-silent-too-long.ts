import { isNotAnswering, useServers } from '../servers/index.js';
import { useNow } from '../time/clock.js';
import { SILENT_TOO_LONG_MS } from './update-model.js';

// The shell and the Updates page both judge by this, so that one cannot wait while the other gave up.
export function useSilentTooLong(serverId: string | null, readAt: number): boolean {
  const { connectionOf, lastAnswerAt } = useServers();
  const now = useNow(1_000);
  if (serverId === null) return false;
  const view = connectionOf(serverId);
  const answeredAt = view !== undefined && isNotAnswering(view) ? (lastAnswerAt(serverId) ?? 0) : 0;
  return now - Math.max(readAt, answeredAt) > SILENT_TOO_LONG_MS;
}
