import { listClientTasksRoute } from '@rumo/contract';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useMachinePresence } from '../components/machines/index.js';
import { usePage } from '../pages/index.js';
import { useProjects } from '../projects/index.js';
import {
  PROJECT_DIRECTORIES,
  useProjectDirectoryCountsQuery,
  useProjectRequests,
} from '../projects/project-requests.js';
import { leanList, useTaskList } from '../tasks/task-list.js';
import { parseTime } from '../time/format.js';
import {
  setupProjectOf,
  setupState,
  type SetupFacts,
  type SetupState,
  type SetupTask,
} from './setup-model.js';

const RAN_TO_ITS_END = ['needs-me', 'done'];

export interface Setup {
  readonly state: SetupState | null;
  readonly unavailable: boolean;
}

export function useSetupState(): SetupState | null {
  return useSetup().state;
}

export function useSetup(): Setup {
  const page = usePage();
  const presence = useMachinePresence();
  const projectData = useProjects();
  const projects = projectData?.projects;
  const directoryQuery = useProjectDirectoryCountsQuery();
  const directoryCounts = directoryQuery.data;
  const tasksQuery = useTaskList().tasks;
  const taskList = tasksQuery.data;
  const features = page?.features;
  const featuresOffered =
    features?.includes('projects') === true && features.includes(PROJECT_DIRECTORIES);

  const setupProjects = useMemo(
    () =>
      projects?.map((project) => ({
        id: project.id,
        isDefault: project.isDefault,
        archived: project.archived,
        position: project.position,
      })),
    [projects],
  );
  const projectId =
    setupProjects === undefined || directoryCounts === undefined
      ? null
      : setupProjectOf(setupProjects, directoryCounts);
  const requests = useProjectRequests(projectId);

  const tasks = useMemo<readonly SetupTask[] | undefined>(
    () =>
      taskList?.map((card) => ({
        id: card.task.id,
        status: card.task.status,
        projectId: card.task.projectId,
      })),
    [taskList],
  );
  const anyEnded = tasks?.some((task) => RAN_TO_ITS_END.includes(task.status)) === true;
  const closed = useQuery({
    queryKey: ['setup', page?.serverId ?? '', page?.keys.keyId ?? '', 'closed-tasks'],
    enabled: page !== null && tasks !== undefined && !anyEnded,
    staleTime: (query) => (query.state.data === true ? Infinity : 0),
    queryFn: async (): Promise<boolean> => {
      if (page === null) return false;
      const answer = await page.call(listClientTasksRoute, {
        ...leanList(page.features),
        closed: 'true',
      });
      return answer.tasks.some((task) => task.closed);
    },
  });

  const machines = presence.machines;
  const loading =
    machines === undefined ||
    setupProjects === undefined ||
    directoryCounts === undefined ||
    tasks === undefined ||
    (requests.isLoading && requests.errorUpdateCount === 0) ||
    (!anyEnded && closed.data === undefined);
  const facts = useMemo<SetupFacts | null>(
    () =>
      loading
        ? null
        : {
            machines: machines.map((entry) => ({
              name: entry.machine.name,
              addedAt: parseTime(entry.machine.createdAt) ?? 0,
              lastSeenAt: entry.lastSeenAt,
            })),
            projects: setupProjects,
            directoryCounts,
            requests: requests.data ?? [],
            tasks,
            hasClosedTask: closed.data === true,
          },
    [loading, machines, setupProjects, directoryCounts, requests.data, tasks, closed.data],
  );
  const state = useMemo(() => (facts === null ? null : setupState(facts)), [facts]);
  const failed =
    presence.failed ||
    projectData?.failed === true ||
    directoryQuery.isError ||
    tasksQuery.isError ||
    requests.isError ||
    closed.isError;
  return { state, unavailable: !featuresOffered || failed };
}
