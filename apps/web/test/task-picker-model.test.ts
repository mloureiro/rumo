import { describe, expect, it } from 'vitest';

import {
  pickerGroups,
  type PickerScope,
  type PickerTask,
} from '../src/components/task-picker/picker-model.js';

const task = (id: string, title: string, over: Partial<PickerTask> = {}): PickerTask => ({
  id,
  title,
  icon: null,
  status: 'todo',
  projectId: 'alpha',
  epicId: null,
  ...over,
});

const scope = (over: Partial<PickerScope> = {}): PickerScope => ({
  taskId: 'self',
  picked: [],
  projectId: 'alpha',
  projectLabel: 'Alpha',
  epicId: 'launch',
  epicLabel: 'Launch',
  ...over,
});

const tasks: readonly PickerTask[] = [
  task('self', 'This very task', { epicId: 'launch' }),
  task('a', 'Write the migration', { epicId: 'launch' }),
  task('b', 'Design the schema', { epicId: 'launch', status: 'running' }),
  task('c', 'Loose chore'),
  task('d', 'Other epic chore', { epicId: 'cleanup' }),
  task('e', 'Home chore', { projectId: 'home' }),
  task('f', 'Already shipped', { epicId: 'launch', status: 'done' }),
];

const shape = (groups: ReturnType<typeof pickerGroups>) =>
  groups.map((group) => [group.label, group.tasks.map((entry) => entry.id)]);

describe('pickerGroups()', () => {
  it('[web-146] lists the epic first under its name, then the rest of the project, in list order', () => {
    expect(shape(pickerGroups(tasks, scope(), ''))).toEqual([
      ['Launch', ['a', 'b']],
      ['Elsewhere in Alpha', ['c', 'd']],
    ]);
  });

  it('[web-146] offers one group named after the project when the task has no epic', () => {
    expect(shape(pickerGroups(tasks, scope({ epicId: null, epicLabel: null }), ''))).toEqual([
      ['Alpha', ['a', 'b', 'c', 'd']],
    ]);
  });

  it('[web-146] leaves out the task itself, the tasks already picked, other projects and done tasks', () => {
    const ids = pickerGroups(tasks, scope({ picked: ['a'] }), '').flatMap((group) =>
      group.tasks.map((entry) => entry.id),
    );
    expect(ids).toEqual(['b', 'c', 'd']);
  });

  it('[web-146] offers every open task of the project to a task that does not exist yet', () => {
    const ids = pickerGroups(tasks, scope({ taskId: null }), '').flatMap((group) =>
      group.tasks.map((entry) => entry.id),
    );
    expect(ids).toEqual(['self', 'a', 'b', 'c', 'd']);
  });

  it('[web-146] filters by title regardless of case and surrounding space, and drops a group left empty', () => {
    expect(shape(pickerGroups(tasks, scope(), '  SCHEMA '))).toEqual([['Launch', ['b']]]);
    expect(shape(pickerGroups(tasks, scope(), 'chore'))).toEqual([
      ['Elsewhere in Alpha', ['c', 'd']],
    ]);
  });

  it('[web-146] answers nothing when no title matches and when nothing is left to pick', () => {
    expect(pickerGroups(tasks, scope(), 'zzz')).toEqual([]);
    expect(pickerGroups([], scope(), '')).toEqual([]);
  });

  it('[web-146] drops the epic group when none of its tasks is left to pick', () => {
    expect(shape(pickerGroups(tasks, scope({ picked: ['a', 'b'] }), ''))).toEqual([
      ['Elsewhere in Alpha', ['c', 'd']],
    ]);
  });
});
