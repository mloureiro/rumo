import {
  ACCOUNT_TABLES,
  FEATURES,
  exportClientAccountRoute,
  getClientKeysRoute,
  getClientRunDefaultsRoute,
  releaseSnapshotClientAccountRoute,
  snapshotClientAccountRoute,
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

const WITHOUT_SNAPSHOT = FEATURES.filter((feature) => feature !== 'export-snapshot');
const SNAPSHOT_ID = '6f1c1f0e-6f0e-4c1b-9d55-0a7d2f6c9a11';

const noDefaults = (account: Row = { model: null, effort: null }) => ({ account, projects: [] });

const pageOver = (store: Store, afterRequest: number, added: Store): Page => {
  let requests = 0;
  const call = async (route: unknown, input: { table?: AccountTable }) => {
    if (route === getClientKeysRoute) return { setup: null };
    if (route === getClientRunDefaultsRoute) return noDefaults();
    if (route !== exportClientAccountRoute || input.table === undefined) {
      throw new Error('unexpected route');
    }
    expect(input).not.toHaveProperty('snapshot');
    const rows = [...(store[input.table] ?? [])];
    requests += 1;
    if (requests === afterRequest) merge(store, added);
    return { rows, next: null };
  };
  return {
    serverId: 'server',
    keys: {},
    features: WITHOUT_SNAPSHOT,
    base: [],
    call,
  } as unknown as Page;
};

interface Call {
  route: unknown;
  input: Record<string, unknown>;
}

const snapshotPage = (
  options: {
    failPage?: boolean;
    failRelease?: boolean;
    features?: readonly string[];
    account?: Row;
  } = {},
) => {
  const calls: Call[] = [];
  const call = async (route: unknown, input: Record<string, unknown>) => {
    calls.push({ route, input });
    if (route === getClientKeysRoute) return { setup: null };
    if (route === getClientRunDefaultsRoute) return noDefaults(options.account);
    if (route === snapshotClientAccountRoute) return { snapshot: SNAPSHOT_ID };
    if (route === releaseSnapshotClientAccountRoute) {
      if (options.failRelease === true) throw new Error('release refused');
      return {};
    }
    if (options.failPage === true && input.table === 'task') throw new Error('page refused');
    return { rows: [], next: null };
  };
  const page = {
    serverId: 'server',
    keys: {},
    features: options.features ?? FEATURES,
    base: [],
    call,
  } as unknown as Page;
  return { page, calls };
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

  it('[web-330] takes one snapshot, reads every page from it and releases it last', async () => {
    const { page, calls } = snapshotPage();
    await buildAccountExport(page, 'owner', '1.0.0', new Date(0));

    expect(calls[0]?.route).toBe(getClientKeysRoute);
    expect(calls[1]?.route).toBe(snapshotClientAccountRoute);
    const reads = calls.filter((entry) => entry.route === exportClientAccountRoute);
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((entry) => entry.input.snapshot === SNAPSHOT_ID)).toBe(true);
    const releases = calls.filter((entry) => entry.route === releaseSnapshotClientAccountRoute);
    expect(releases).toHaveLength(1);
    expect(releases[0]?.input).toEqual({ snapshot: SNAPSHOT_ID });
    expect(calls.at(-1)).toBe(releases[0]);
  });

  it.each([
    { features: FEATURES, asked: ['task'] },
    { features: FEATURES.filter((feature) => feature !== 'follow-up-start'), asked: [] },
  ])(
    '[web-470] asks for the follow-up switch on the task reads $asked, only where the server offers it',
    async ({ features, asked }) => {
      const { page, calls } = snapshotPage({ features });
      await buildAccountExport(page, 'owner', '1.0.0', new Date(0));

      const asking = calls.filter((entry) => 'withFollowUpStart' in entry.input);
      expect(asking.map((entry) => entry.input.table)).toEqual(asked);
      expect(asking.every((entry) => entry.input.withFollowUpStart === 'true')).toBe(true);
    },
  );

  it.each([
    { features: FEATURES, asked: ['transcript_run'] },
    { features: FEATURES.filter((feature) => feature !== 'run-directory'), asked: [] },
  ])(
    '[web-637] asks for the directory of a run on the reads $asked, only where the server offers it',
    async ({ features, asked }) => {
      const { page, calls } = snapshotPage({ features });
      await buildAccountExport(page, 'owner', '1.0.0', new Date(0));
      const asking = calls.filter((entry) => 'withRunDirectory' in entry.input);
      expect(asking.map((entry) => entry.input.table)).toEqual(asked);
    },
  );

  it.each([
    { features: FEATURES, asked: ['epic'] },
    { features: FEATURES.filter((feature) => feature !== 'epic-root'), asked: [] },
  ])(
    '[web-699] asks for the root task of an epic on the reads $asked, only where the server offers it',
    async ({ features, asked }) => {
      const { page, calls } = snapshotPage({ features });
      await buildAccountExport(page, 'owner', '1.0.0', new Date(0));
      const asking = calls.filter((entry) => 'withEpicRoot' in entry.input);
      expect(asking.map((entry) => entry.input.table)).toEqual(asked);
    },
  );

  it.each([
    { features: FEATURES, asked: ['schedule', 'task'] },
    { features: FEATURES.filter((feature) => feature !== 'engines'), asked: [] },
  ])(
    '[web-759] asks for the engine on the reads $asked, only where the server offers it',
    async ({ features, asked }) => {
      const { page, calls } = snapshotPage({ features });
      await buildAccountExport(page, 'owner', '1.0.0', new Date(0));
      const asking = calls.filter((entry) => 'withEngine' in entry.input);
      expect(asking.map((entry) => entry.input.table).sort()).toEqual(asked);
      expect(asking.every((entry) => entry.input.withEngine === 'true')).toBe(true);
    },
  );

  it.each([
    {
      features: FEATURES,
      account: { model: 'opus', effort: 'high' },
      keys: { defaultModel: 'opus', defaultEffort: 'high' },
      asked: ['project'],
    },
    { features: FEATURES, account: { model: null, effort: null }, keys: {}, asked: ['project'] },
    {
      features: FEATURES.filter((feature) => feature !== 'run-defaults'),
      account: { model: 'opus', effort: 'high' },
      keys: {},
      asked: [],
    },
  ])(
    '[web-748] writes the account defaults $keys and asks for the project ones on $asked, only where the server offers them',
    async ({ features, account, keys, asked }) => {
      const { page, calls } = snapshotPage({ features, account });

      const file = await buildAccountExport(page, 'owner', '1.0.0', new Date(0));

      const user = JSON.parse(file.split('\n')[1] ?? '') as { row: Row };
      expect(user.row).toEqual({
        createdAt: new Date(0).toISOString(),
        keyId: null,
        keySlots: null,
        source: null,
        ...keys,
      });
      const asking = calls.filter((entry) => 'withRunDefaults' in entry.input);
      expect(asking.map((entry) => entry.input.table)).toEqual(asked);
      expect(calls.filter((entry) => entry.route === getClientRunDefaultsRoute)).toHaveLength(
        asked.length,
      );
    },
  );

  it('[web-330] releases the snapshot after a failed page and keeps the page error', async () => {
    const { page, calls } = snapshotPage({ failPage: true });

    await expect(buildAccountExport(page, 'owner', '1.0.0', new Date(0))).rejects.toThrow(
      'page refused',
    );
    expect(calls.at(-1)?.route).toBe(releaseSnapshotClientAccountRoute);
  });

  it('[web-330] returns the export when the release fails', async () => {
    const { page } = snapshotPage({ failRelease: true });

    const file = await buildAccountExport(page, 'owner', '1.0.0', new Date(0));

    expect(file.endsWith('\n')).toBe(true);
  });
});
