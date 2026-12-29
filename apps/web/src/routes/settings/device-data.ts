import { listClientDevicesRoute } from '@rumo/contract';
import { useQuery } from '@tanstack/react-query';

import { callRoute } from '../../auth/api.js';
import { useServers } from '../../servers/index.js';

export const DEVICES_FEATURE = 'devices';

export function useDevices() {
  const { active, clientOf, connectionOf } = useServers();
  const serverId = active?.id ?? null;
  const view = serverId === null ? null : connectionOf(serverId);
  const offered =
    view !== null && 'server' in view && view.server.server.features.includes(DEVICES_FEATURE);
  const query = useQuery({
    queryKey: ['devices', serverId],
    queryFn: ({ signal }) =>
      callRoute(
        clientOf(serverId as string) as NonNullable<ReturnType<typeof clientOf>>,
        listClientDevicesRoute,
        {},
        { signal },
      ),
    enabled: serverId !== null && offered,
  });
  return { serverId, offered, query };
}
