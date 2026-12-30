import { isNotAnswering, useServers } from '../servers/index.js';

function useSilentServer(serverId?: string): string | null {
  const { active, servers, connectionOf } = useServers();
  const server = servers.find((entry) => entry.id === (serverId ?? active?.id));
  return server !== undefined && isNotAnswering(connectionOf(server.id)) ? server.name : null;
}

export const useIsSilent = (serverId?: string): boolean => useSilentServer(serverId) !== null;

export function useSilentReason(button: string, serverId?: string): string | null {
  const name = useSilentServer(serverId);
  return name === null ? null : `${name} is not answering. ${button} works again when it answers.`;
}
