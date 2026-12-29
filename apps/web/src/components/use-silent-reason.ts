import { isNotAnswering, useServers } from '../servers/index.js';

export function useSilentReason(button: string, serverId?: string): string | null {
  const { active, servers, connectionOf } = useServers();
  const server = servers.find((entry) => entry.id === (serverId ?? active?.id));
  if (server === undefined || !isNotAnswering(connectionOf(server.id))) return null;
  return `${server.name} is not answering. ${button} works again when it answers.`;
}
