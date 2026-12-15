import type { TaskStatus } from '@rumo/contract';

export interface PickerTask {
  readonly id: string;
  readonly title: string;
  readonly icon: string | null;
  readonly status: TaskStatus;
  readonly projectId: string;
  readonly epicId: string | null;
}

export interface PickerScope {
  readonly taskId: string | null;
  readonly picked: readonly string[];
  readonly projectId: string;
  readonly projectLabel: string;
  readonly epicId: string | null;
  readonly epicLabel: string | null;
}

export interface PickerGroup {
  readonly key: 'epic' | 'project';
  readonly label: string;
  readonly tasks: readonly PickerTask[];
}

export function pickerGroups(
  tasks: readonly PickerTask[],
  scope: PickerScope,
  query: string,
): readonly PickerGroup[] {
  const needle = query.trim().toLowerCase();
  const offered = tasks.filter(
    (entry) =>
      entry.projectId === scope.projectId &&
      entry.status !== 'done' &&
      entry.id !== scope.taskId &&
      !scope.picked.includes(entry.id) &&
      entry.title.toLowerCase().includes(needle),
  );
  const inEpic = (entry: PickerTask): boolean =>
    scope.epicId !== null && entry.epicId === scope.epicId;
  const groups: PickerGroup[] = [
    {
      key: 'epic',
      label: scope.epicLabel ?? 'This epic',
      tasks: offered.filter(inEpic),
    },
    {
      key: 'project',
      label: scope.epicId === null ? scope.projectLabel : `Elsewhere in ${scope.projectLabel}`,
      tasks: offered.filter((entry) => !inEpic(entry)),
    },
  ];
  return groups.filter((group) => group.tasks.length > 0);
}
