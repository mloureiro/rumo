import { mayBeRestarting } from './update-model.js';
import { useHeldUpdate } from './update-query.js';
import { useSilentTooLong } from './use-silent-too-long.js';

// Whether a server that does not answer is restarting for an update, judged by the job read last.
export function useUpdating(serverId: string | null): boolean {
  const held = useHeldUpdate(serverId ?? '');
  const job = held.data?.job ?? null;
  const restarting = job !== null && mayBeRestarting(job);
  const tooLong = useSilentTooLong(restarting ? serverId : null, held.dataUpdatedAt);
  return restarting && !tooLong;
}
