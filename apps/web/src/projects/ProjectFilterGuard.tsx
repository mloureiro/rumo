import { useEffect, type ReactNode } from 'react';

import { ServerScope, useServers } from '../servers/index.js';
import { useProjectFilter } from './project-filter.js';
import { useProjects } from './use-projects.js';

function ServerProjectGuard(): ReactNode {
  const data = useProjects();
  const { projectId, choose } = useProjectFilter();
  const projects = data?.failed === false ? data.projects : undefined;
  useEffect(() => {
    if (projectId === null || projects === undefined) return;
    if (!projects.some((project) => project.id === projectId && !project.archived)) choose(null);
  }, [projectId, projects, choose]);
  return null;
}

export function ProjectFilterGuard(): ReactNode {
  return useServers().servers.map((server) => (
    <ServerScope key={server.id} server={server}>
      <ServerProjectGuard />
    </ServerScope>
  ));
}
