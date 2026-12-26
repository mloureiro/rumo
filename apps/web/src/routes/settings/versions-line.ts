import { BUILD_COMMIT } from '../../build-info.js';
import { useServers } from '../../servers/index.js';
import { versionLabel } from '../../version-label.js';
import { PART_VERSION } from '../../version.js';

export function useVersionsLine(): string {
  const { active, connectionOf } = useServers();
  const view = active === null ? null : connectionOf(active.id);
  const client = versionLabel(PART_VERSION, BUILD_COMMIT);
  if (view === null || !('server' in view)) return `Client ${client}`;
  const { server, commit } = view.server;
  return `Client ${client}, server ${versionLabel(server.version, commit)}`;
}
