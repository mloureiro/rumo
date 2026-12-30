import { useEpics } from '../../epics/index.js';
import { useProjectDirectoryCounts } from '../../projects/declared-directories.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { useClosedCount } from '../../tasks/closed-cards.js';
import { useTaskList } from '../../tasks/task-list.js';
import { useSchedules } from '../automation/index.js';

export interface ProjectUse {
  readonly counts: string | null;
  readonly epics: string | null;
  readonly severalEpics: boolean;
  readonly running: readonly BoardCard[];
}

const counted = (count: number | undefined, one: string, many: string): readonly string[] =>
  count === undefined || count === 0 ? [] : [`${count} ${count === 1 ? one : many}`];

const inWords = (parts: readonly string[]): string => {
  const last = parts.at(-1) ?? '';
  const before = parts.slice(0, -1);
  if (before.length === 0) return last;
  return `${before.join(', ')}${before.length > 1 ? ',' : ''} and ${last}`;
};

const epicsText = (labels: readonly string[]): string | null => {
  if (labels.length === 0) return null;
  if (labels.length > 2) return `${labels.length} epics`;
  return `the ${labels.length === 1 ? 'epic' : 'epics'} ${labels.join(' and ')}`;
};

export function useProjectUse(projectId: string): ProjectUse {
  const open = useTaskList().tasks.data?.filter((card) => card.task.projectId === projectId);
  const closed = useClosedCount(projectId);
  const schedules = useSchedules(projectId)?.schedules;
  const directories = useProjectDirectoryCounts()?.get(projectId);
  const epicLabels = (useEpics()?.epics ?? [])
    .filter((epic) => epic.projectId === projectId)
    .map((epic) => epic.label);
  const epics = epicsText(epicLabels);
  const parts = [
    ...counted(open?.length, 'open task', 'open tasks'),
    ...counted(closed, 'closed task', 'closed tasks'),
    ...counted(schedules?.length, 'schedule', 'schedules'),
    ...counted(directories, 'directory', 'directories'),
    ...(epics === null ? [] : [epics]),
  ];
  return {
    counts: parts.length === 0 ? null : `${inWords(parts)}.`,
    epics,
    severalEpics: epicLabels.length > 1,
    running: (open ?? []).filter((card) => card.task.status === 'running'),
  };
}
