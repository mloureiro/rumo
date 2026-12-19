import {
  ACCOUNT_TABLES,
  FEATURES,
  exportClientAccountRoute,
  getClientKeysRoute,
  type AccountTable,
} from '@rumo/contract';
import { describe, expect, it } from 'vitest';

import type { Page } from '../src/pages/index.js';
import { buildAccountExport } from '../src/routes/settings/account-export.js';

type Row = Record<string, unknown>;
type Store = Partial<Record<AccountTable, Row[]>>;

const REFERENCES: readonly (readonly [AccountTable, string, AccountTable, string])[] = [
  ['epic', 'projectId', 'project', 'id'],
  ['directory', 'projectId', 'project', 'id'],
  ['directory', 'machineName', 'machine', 'name'],
  ['legacy_dirs', 'machineName', 'machine', 'name'],
  ['task', 'projectId', 'project', 'id'],
  ['task', 'epicId', 'epic', 'id'],
  ['task', 'directoryId', 'directory', 'id'],
  ['task_dependency', 'taskId', 'task', 'id'],
  ['task_dependency', 'blockerId', 'task', 'id'],
  ['schedule', 'projectId', 'project', 'id'],
  ['note', 'taskId', 'task', 'id'],
  ['task_pr', 'taskId', 'task', 'id'],
  ['transcript_run', 'taskId', 'task', 'id'],
  ['transcript_event', 'runId', 'transcript_run', 'id'],
  ['device', 'machine', 'machine', 'name'],
];

const family = (n: string): Store => ({
  project: [{ id: `project-${n}` }],
  epic: [{ id: `epic-${n}`, projectId: `project-${n}` }],
  machine: [{ id: `machine-${n}`, name: `machine-${n}` }],
  directory: [{ id: `directory-${n}`, projectId: `project-${n}`, machineName: `machine-${n}` }],
  legacy_dirs: [{ id: `legacy-${n}`, machineName: `machine-${n}` }],
  task: [
    {
      id: `task-${n}`,
      projectId: `project-${n}`,
      epicId: `epic-${n}`,
      directoryId: `directory-${n}`,
    },
  ],
  task_dependency: [{ id: `dependency-${n}`, taskId: `task-${n}`, blockerId: `task-${n}` }],
  schedule: [{ id: `schedule-${n}`, projectId: `project-${n}` }],
  note: [{ id: `note-${n}`, taskId: `task-${n}` }],
  task_pr: [{ id: `pr-${n}`, taskId: `task-${n}` }],
  transcript_run: [{ id: `run-${n}`, taskId: `task-${n}` }],
  transcript_event: [{ id: `event-${n}`, runId: `run-${n}` }],
  device: [{ id: `device-${n}`, machine: `machine-${n}` }],
});

const merge = (store: Store, added: Store): void => {
  for (const table of ACCOUNT_TABLES) {
    store[table] = [...(store[table] ?? []), ...(added[table] ?? [])];
  }
};

const pageOver = (store: Store, afterRequest: number, added: Store): Page => {
  let requests = 0;
  const call = async (route: unknown, input: { table?: AccountTable }) => {
    if (route === getClientKeysRoute) return { setup: null };
    if (route !== exportClientAccountRoute || input.table === undefined) {
      throw new Error('unexpected route');
    }
    const rows = [...(store[input.table] ?? [])];
    requests += 1;
    if (requests === afterRequest) merge(store, added);
    return { rows, next: null };
  };
  return { serverId: 'server', keys: {}, features: FEATURES, base: [], call } as unknown as Page;
};

const danglingIn = (file: string): string[] => {
  const rows = new Map<string, Row[]>();
  for (const line of file.trim().split('\n').slice(1)) {
    const record = JSON.parse(line) as { table: string; row: Row };
    rows.set(record.table, [...(rows.get(record.table) ?? []), record.row]);
  }
  return REFERENCES.flatMap(([table, key, parent, parentKey]) => {
    const parents = new Set((rows.get(parent) ?? []).map((row) => row[parentKey]));
    return (rows.get(table) ?? [])
      .filter((row) => !parents.has(row[key]))
      .map(() => `${table}.${key} → ${parent}`);
  });
};

describe('account export', () => {
  it('[web-075] rows added at any point of an export never leave a child without its parent in the file', async () => {
    const requestCount = ACCOUNT_TABLES.length;
    for (let k = 1; k <= requestCount; k += 1) {
      const store: Store = {};
      merge(store, family('1'));
      const page = pageOver(store, k, family('2'));
      const file = await buildAccountExport(page, 'owner', '1.0.0', new Date(0));
      expect({ k, dangling: danglingIn(file) }).toEqual({ k, dangling: [] });
    }
  });
});
