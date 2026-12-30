import { isNotAnswering, useServers, type ServerEntry } from '../servers/index.js';
import { UPDATING_TEXT } from '../updates/update-model.js';
import { useUpdating } from '../updates/use-updating.js';

function useSilentServer(serverId?: string): ServerEntry | null {
  const { active, servers, connectionOf } = useServers();
  const server = servers.find((entry) => entry.id === (serverId ?? active?.id));
  return server !== undefined && isNotAnswering(connectionOf(server.id)) ? server : null;
}

export const useIsSilent = (serverId?: string): boolean => useSilentServer(serverId) !== null;

export function useSilentReason(button: string, serverId?: string): string | null {
  const server = useSilentServer(serverId);
  const updating = useUpdating(server?.id ?? null);
  if (server === null) return null;
  return updating
    ? UPDATING_TEXT
    : `${server.name} is not answering. ${button} works again when it answers.`;
}
