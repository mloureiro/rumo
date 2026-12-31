import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  ACCOUNT_TABLES,
  boardExportRecord,
  type AccountTable,
  type BoardExportRecord,
} from '@rumo/contract';
import { eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { fixedClock } from '../src/clock.js';
import * as schema from '../src/db/schema/index.js';
import { runImport } from '../src/import-command.js';
import { encodeCursor } from '../src/modules/board-export/account.js';
import { runCleanup } from '../src/modules/cleanup/index.js';
import {
  BoardImportRefusal,
  SNAPSHOT_LIFETIME_MS,
  takeSnapshot as storeSnapshot,
  formatImportReport,
  importBoard,
  readBoardFile,
} from '../src/modules/board-export/index.js';
import type { Database } from '../src/modules/database/index.js';
import { createMemoryEvents } from '../src/modules/events/index.js';
import { bootOn, CLIENT_HEADERS } from './fixtures/board.js';
import { expectHeldUntilStarted } from './fixtures/proposals.js';
import {
  countsOf,
  envelope,
  EPIC_ID,
  exportFile,
  PROJECT_DEFAULT,
  PROJECT_SIDE,
  syntheticRecords,
  WATCH_STOPS,
} from './fixtures/synthetic-board.js';
import { TARGETS, type OpenedTarget } from './integration/targets.js';
import { tokenHashOf } from './fixtures/tokens.js';

const IMPORT_ORDER: readonly AccountTable[] = [
  'project',
  'epic',
  'machine',
  'directory',
  'task',
  'task_dependency',
  'schedule',
  'note',
  'task_pr',
  'transcript_run',
  'transcript_event',
  'shared_agents',
  'link_rules',
  'title_rules',
  'setting',
  'legacy_dirs',
  'device',
];

const BULK_IDS = Array.from(
  { length: 450 },
  (_, index) => `bulk-${String(index).padStart(4, '0')}`,
);

const bulkTasks = () =>
  BULK_IDS.map((id, index) => ({
    id,
    title: envelope('bulk'),
    input: envelope('bulk'),
    position: index,
    projectId: PROJECT_DEFAULT,
  }));

const scratch: string[] = [];
const writeExport = (records: readonly BoardExportRecord[]): string => {
  const dir = mkdtempSync(join(tmpdir(), 'board-api-export-'));
  scratch.push(dir);
  const file = join(dir, 'board.jsonl');
  writeFileSync(file, exportFile(records));
  return file;
};

afterAll(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const importFrom = async (
  database: Database,
  records: readonly BoardExportRecord[],
  noLoginUser: string | null = null,
) => importBoard(database, await readBoardFile(writeExport(records)), { noLoginUser });

const holds = (database: Database, owner: string): Promise<boolean> =>
  database.withOwner(
    owner,
    async (tx) => (await tx.$count(schema.appUser, eq(schema.appUser.username, owner))) > 0,
  );

const taskIds = (database: Database, owner: string): Promise<string[]> =>
  database.withOwner(owner, async (tx) =>
    (await tx.select({ id: schema.task.id }).from(schema.task)).map((row) => row.id).sort(),
  );

describe.each(TARGETS)('board import on $name', (target) => {
  describe.skipIf(!target.enabled)('', () => {
    let opened: OpenedTarget;
    let database: Database;

    beforeAll(async () => {
      opened = await target.open();
      database = opened.database;
    });

    afterAll(async () => {
      await opened.cleanup();
    });

    it('[api-190] imports the run defaults of the account and of a project', async () => {
      const run = { defaultModel: 'opus', defaultEffort: 'high' };
      const records = syntheticRecords({ owner: 'defaults-import' }).map((record) =>
        record.table === 'user' || record.table === 'project'
          ? ({ ...record, row: { ...record.row, ...run } } as BoardExportRecord)
          : record,
      );
      await importFrom(database, records);

      const [user, projects] = await database.withOwner('defaults-import', async (tx) => [
        await tx
          .select({ model: schema.appUser.defaultModel, effort: schema.appUser.defaultEffort })
          .from(schema.appUser)
          .where(eq(schema.appUser.username, 'defaults-import')),
        await tx
          .select({ model: schema.project.defaultModel, effort: schema.project.defaultEffort })
          .from(schema.project),
      ]);
      const stored = { model: 'opus', effort: 'high' };
      expect(user).toEqual([stored]);
      expect(projects.length).toBeGreaterThan(0);
      for (const row of projects) expect(row).toEqual(stored);
    });

    it('[api-197] imports the engine of a task and a schedule, and a row written before engines imports with none', async () => {
      const owner = 'engine-import';
      const records = syntheticRecords({ owner }).map((record) => {
        if (record.table === 'task' && record.row.id === 't-beta')
          return { ...record, row: { ...record.row, engine: 'codex' } } as BoardExportRecord;
        if (record.table === 'schedule' && record.row.id === 's-base')
          return { ...record, row: { ...record.row, engine: 'claude:kimi' } } as BoardExportRecord;
        return record;
      });
      await importFrom(database, records);

      const [tasks, schedules] = await database.withOwner(owner, async (tx) => [
        await tx.select({ id: schema.task.id, engine: schema.task.engine }).from(schema.task),
        await tx
          .select({ id: schema.schedule.id, engine: schema.schedule.engine })
          .from(schema.schedule),
      ]);
      expect(tasks.find((row) => row.id === 't-beta')?.engine).toBe('codex');
      expect(schedules.find((row) => row.id === 's-base')?.engine).toBe('claude:kimi');
      const others = [
        ...tasks.filter((row) => row.id !== 't-beta'),
        ...schedules.filter((row) => row.id !== 's-base'),
      ];
      expect(others.length).toBeGreaterThan(0);
      expect(others.map((row) => row.engine)).toEqual(others.map(() => null));
    });

    it('[api-123] imports every owner in one run and reports per-table, per-owner counts that match the file', async () => {
      const alice = syntheticRecords({ owner: 'alice-import' });
      const bob = syntheticRecords({ owner: 'bob-import', machines: ['solo'] });
      const reports = await importFrom(database, [...alice, ...bob]);

      expect(reports.map((report) => report.owner)).toEqual(['alice-import', 'bob-import']);
      for (const [owner, records] of [
        ['alice-import', alice],
        ['bob-import', bob],
      ] as const) {
        const expected = countsOf(records);
        const reported = Object.fromEntries(
          reports
            .find((report) => report.owner === owner)
            ?.counts.map((entry) => [entry.table, entry.count]) ?? [],
        );
        expect(reported).toEqual(expected);
      }
      const text = formatImportReport(reports);
      expect(text).toMatch(/^ {2}task: 4$/m);
      expect(text).toMatch(/^ {2}note: 3$/m);
      expect(text).toMatch(/count check passed/);
    });

    it('[api-123] keeps sealed values, ids, key slots and the limits the export schema allows', async () => {
      const owner = 'carol-import';
      await importFrom(database, syntheticRecords({ owner }));
      await database.withOwner(owner, async (tx) => {
        const [parent] = await tx.select().from(schema.task).where(eq(schema.task.id, 't-parent'));
        expect(parent?.watchStops).toEqual(WATCH_STOPS);
        expect(parent?.title).toBe(envelope('title-t-parent'));
        const [server] = await tx.select().from(schema.note).where(eq(schema.note.id, 'n-server'));
        expect(server?.body).toHaveLength(305);
        const events = await tx.select().from(schema.transcriptEvent);
        expect(events.find((event) => event.seq === 0)).toMatchObject({
          output: null,
          outputSize: 12,
        });
        const [user] = await tx.select().from(schema.appUser);
        expect(user?.keyId).toBe('0123456789abcdef');
        const seen = await tx
          .select({ id: schema.task.id, at: schema.task.proposalSeenAt })
          .from(schema.task)
          .where(inArray(schema.task.id, ['t-unassigned', 't-parent']));
        expect(seen.find((row) => row.id === 't-unassigned')?.at?.toISOString()).toBe(
          '2026-03-01T10:00:00.000Z',
        );
        expect(seen.find((row) => row.id === 't-parent')?.at).toBeNull();
        const [child] = await tx.select().from(schema.task).where(eq(schema.task.id, 't-child'));
        expect(child).toMatchObject({
          parentId: 't-parent',
          openQuestionNoteId: 'n-question',
          directoryId: null,
          legacyDirectory: envelope('legacy-child'),
          epicId: EPIC_ID,
        });
        const [epic] = await tx.select().from(schema.epic);
        expect(epic).toMatchObject({
          id: EPIC_ID,
          projectId: PROJECT_DEFAULT,
          name: envelope('epic-name'),
          closedAt: new Date('2026-03-02T11:30:00.000Z'),
        });
        const [dependency] = await tx.select().from(schema.taskDependency);
        expect(dependency).toMatchObject({ taskId: 't-child', blockerId: 't-parent' });
        const [used] = await tx.select().from(schema.directory);
        expect(used?.lastUsedAt).toEqual(new Date('2026-03-02T11:30:00.000Z'));
        const schedules = await tx.select().from(schema.schedule);
        expect(schedules.find((row) => row.id === 's-after')?.afterScheduleId).toBe('s-base');
        const dirs = await tx.select().from(schema.legacyDirs);
        expect(dirs.map((row) => row.machineId).sort()).toEqual(['alpha', 'beta']);
      });
    });

    it('[api-123] a file written before directories remembered their last use imports them with none', async () => {
      const owner = 'hana-import';
      const older = syntheticRecords({ owner }).map((entry) => {
        if (entry.table !== 'directory') return entry;
        return { ...entry, row: { ...entry.row, lastUsedAt: undefined } };
      });
      await importFrom(database, older);
      await database.withOwner(owner, async (tx) => {
        const [stored] = await tx.select().from(schema.directory);
        expect(stored?.lastUsedAt).toBeNull();
      });
    });

    it('[api-182] a file written before epics kept their root task imports them with none', async () => {
      const owner = 'jade-import';
      const older = syntheticRecords({ owner }).map((entry) => {
        if (entry.table !== 'epic') return entry;
        return { ...entry, row: { ...entry.row, rootTaskId: undefined } };
      });
      await importFrom(database, older);
      await database.withOwner(owner, async (tx) => {
        const [stored] = await tx.select().from(schema.epic);
        expect(stored?.rootTaskId).toBeNull();
      });
    });

    it('[api-148] a task row without the follow-up switch imports with it off, and an agent task there that never ran as a proposal', async () => {
      const owner = 'ivo-import';
      const agent = { createdBy: 'agent', parentId: null, legacyDirectory: null } as const;
      const extras = [
        { ...agent, id: 'old-never-ran' },
        { ...agent, id: 'old-was-active', lastActiveAt: '2026-03-01T10:00:00.000Z' },
        { ...agent, id: 'new-started', startsFollowUps: false },
        { ...agent, id: 'old-closed', closed: true, closedAt: '2026-03-01T10:00:00.000Z' },
      ];
      const records = syntheticRecords({ owner }).flatMap((entry) =>
        entry.table === 'task' && entry.row.id === 't-beta'
          ? [entry, ...extras.map((extra) => ({ ...entry, row: { ...entry.row, ...extra } }))]
          : [entry],
      );
      await importFrom(database, records);
      const stored = await database.withOwner(owner, (tx) =>
        tx
          .select({
            id: schema.task.id,
            status: schema.task.status,
            proposed: schema.task.proposed,
            closed: schema.task.closed,
            startsFollowUps: schema.task.startsFollowUps,
          })
          .from(schema.task)
          .where(
            inArray(
              schema.task.id,
              extras.map((extra) => extra.id),
            ),
          ),
      );
      const row = (id: string, status: string, proposed: boolean, closed = false) => ({
        id,
        status,
        proposed,
        closed,
        startsFollowUps: false,
      });
      expect(stored.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
        row('new-started', 'todo', false),
        row('old-closed', 'backlog', true, true),
        row('old-never-ran', 'backlog', true),
        row('old-was-active', 'todo', false),
      ]);
      await expectHeldUntilStarted(database, owner, 'old-closed');
    });

    it('[api-123] refuses a target that already holds any of the owners and writes nothing', async () => {
      await importFrom(database, syntheticRecords({ owner: 'dave-import' }));
      const records = [
        ...syntheticRecords({ owner: 'erin-import' }),
        ...syntheticRecords({ owner: 'dave-import', tokenSeed: 'again' }),
      ];
      await expect(importFrom(database, records)).rejects.toThrow(
        /already holds the owner "dave-import"/,
      );
      expect(await holds(database, 'erin-import')).toBe(false);
    });

    it('[api-123] runs in one transaction: a refused row in a later owner rolls back the earlier one', async () => {
      const broken = syntheticRecords({ owner: 'gina-import' });
      const index = broken.findIndex((entry) => entry.table === 'task_pr');
      const original = broken[index] as Extract<BoardExportRecord, { table: 'task_pr' }>;
      broken[index] = { ...original, row: { ...original.row, taskId: 'missing-task' } };
      await expect(
        importFrom(database, [...syntheticRecords({ owner: 'frank-import' }), ...broken]),
      ).rejects.toThrow(BoardImportRefusal);
      expect(await holds(database, 'frank-import')).toBe(false);
      expect(await holds(database, 'gina-import')).toBe(false);
    });

    it('[api-123] in no-login mode refuses an export whose owner is not NO_LOGIN_USER', async () => {
      await expect(
        importFrom(database, syntheticRecords({ owner: 'harry-import' }), 'someone-else'),
      ).rejects.toThrow(/not the NO_LOGIN_USER "someone-else"/);
      expect(await holds(database, 'harry-import')).toBe(false);
      await importFrom(database, syntheticRecords({ owner: 'ines-import' }), 'ines-import');
      expect(await holds(database, 'ines-import')).toBe(true);
    });

    it('[api-123] refuses an owner without exactly one user row', async () => {
      const withoutUser = syntheticRecords({ owner: 'jack-import' }).filter(
        (entry) => entry.table !== 'user',
      );
      await expect(importFrom(database, withoutUser)).rejects.toThrow(/exactly one user row/);
    });
  });
});

describe('rumo-api import', () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  const environment = (owner: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'board-api-import-db-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return { DATABASE_URL: `pglite://${dir}`, NO_LOGIN_USER: owner };
  };

  const capture = () => {
    const out: string[] = [];
    const err: string[] = [];
    return {
      out,
      err,
      options: { out: (text: string) => out.push(text), err: (text: string) => err.push(text) },
    };
  };

  it('[api-123] prints one line per table with its count and the count check, then refuses a second run', async () => {
    const records = syntheticRecords({ owner: 'cli-owner' });
    const file = writeExport(records);
    const env = environment('cli-owner');
    const first = capture();
    expect(await runImport(['--file', file], env, first.options)).toBe(0);
    const report = first.out.join('');
    for (const [table, count] of Object.entries(countsOf(records))) {
      expect(report).toMatch(new RegExp(`^ {2}${table}: ${count}$`, 'm'));
    }
    expect(report).toContain('owner cli-owner');
    expect(report).toContain('count check passed');

    const second = capture();
    expect(await runImport([`--file=${file}`], env, second.options)).toBe(1);
    expect(second.err.join('')).toMatch(/already holds the owner "cli-owner"/);
  });

  it('[api-123] refuses an owner other than NO_LOGIN_USER and a missing or unreadable file', async () => {
    const file = writeExport(syntheticRecords({ owner: 'cli-other' }));
    const refused = capture();
    expect(await runImport(['--file', file], environment('cli-expected'), refused.options)).toBe(1);
    expect(refused.err.join('')).toMatch(/NO_LOGIN_USER "cli-expected"/);

    const missing = capture();
    expect(
      await runImport(
        ['--file', '/nonexistent/board.jsonl'],
        environment('cli-expected'),
        missing.options,
      ),
    ).toBe(1);
    const usage = capture();
    expect(await runImport([], environment('cli-expected'), usage.options)).toBe(2);
  });

  it('[api-123] names the line of an invalid export', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'board-api-export-'));
    scratch.push(dir);
    const file = join(dir, 'bad.jsonl');
    const lines = exportFile(syntheticRecords({ owner: 'cli-bad' })).split('\n');
    lines[3] = '{"owner":"cli-bad","table":"nope","row":{}}';
    writeFileSync(file, lines.join('\n'));
    const result = capture();
    expect(await runImport(['--file', file], environment('cli-bad'), result.options)).toBe(1);
    expect(result.err.join('')).toMatch(/line 4/);
  });
});

describe.each(TARGETS)('account export and import on $name', (target) => {
  describe.skipIf(!target.enabled)('', () => {
    let source: OpenedTarget;
    let destination: OpenedTarget;
    let sourceApp: FastifyInstance;
    let destinationApp: FastifyInstance;
    const owner = 'mover';
    const records = syntheticRecords({ owner });

    const call = async (app: FastifyInstance, url: string, payload?: unknown) => {
      const answer = await app.inject({
        method: payload === undefined ? 'GET' : 'POST',
        url,
        headers: CLIENT_HEADERS,
        ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
      });
      return { status: answer.statusCode, body: answer.json() as Record<string, unknown> };
    };

    const exportAll = async (
      app: FastifyInstance,
      table: AccountTable,
      snapshot?: string,
      asked: Partial<
        Record<
          | 'withFollowUpStart'
          | 'withRunDirectory'
          | 'withEpicRoot'
          | 'withRunDefaults'
          | 'withEngine',
          'true'
        >
      > = {},
    ): Promise<unknown[]> => {
      const rows: unknown[] = [];
      let cursor: string | undefined;
      do {
        const query = new URLSearchParams({
          table,
          ...(cursor === undefined ? {} : { cursor }),
          ...(snapshot === undefined ? {} : { snapshot }),
          ...asked,
        });
        const page = await call(app, `/api/client/account/export?${query.toString()}`);
        expect(page.status).toBe(200);
        rows.push(...(page.body.rows as unknown[]));
        cursor = (page.body.next as string | null) ?? undefined;
      } while (cursor !== undefined);
      return rows;
    };

    const questionOf = (database: Database, id: string): Promise<string | null | undefined> =>
      database.withOwner(
        owner,
        async (tx) =>
          (
            await tx
              .select({ question: schema.task.openQuestionNoteId })
              .from(schema.task)
              .where(eq(schema.task.id, id))
          )[0]?.question,
      );

    const setQuestion = (database: Database, id: string, question: string | null) =>
      database.withOwner(owner, (tx) =>
        tx.update(schema.task).set({ openQuestionNoteId: question }).where(eq(schema.task.id, id)),
      );

    interface Answer {
      status: number;
      body: Record<string, unknown>;
    }
    interface Moved {
      tables: { table: AccountTable; sent: number; answer: Answer }[];
      pointing: { sent: number; answer: Answer };
    }
    let moved: Moved;

    const moveAccount = async (): Promise<Moved> => {
      const tables: Moved['tables'] = [];
      for (const table of IMPORT_ORDER) {
        const rows = await exportAll(sourceApp, table, undefined, {
          withFollowUpStart: 'true',
          withEpicRoot: 'true',
        });
        if (rows.length === 0) continue;
        const answer = await call(destinationApp, '/api/client/account/import', {
          keyId: '0123456789abcdef',
          table,
          rows,
        });
        tables.push({ table, sent: rows.length, answer });
      }
      const taskRows = (await exportAll(sourceApp, 'task')) as Record<string, unknown>[];
      const asking = taskRows.filter((row) => typeof row.openQuestionNoteId === 'string');
      const answer = await call(destinationApp, '/api/client/account/import', {
        keyId: '0123456789abcdef',
        table: 'task',
        rows: asking,
      });
      return { tables, pointing: { sent: asking.length, answer } };
    };

    beforeAll(async () => {
      source = await target.open();
      destination = await target.open();
      await importBoard(source.database, await readBoardFile(writeExport(records)), {
        noLoginUser: owner,
      });
      await destination.database.withOwner(owner, async (tx) => {
        await tx.insert(schema.appUser).values({
          username: owner,
          keyId: '0123456789abcdef',
          keySlots: [{ kind: 'recovery', wrapped: `abw1.${'W'.repeat(80)}` }] as never,
        });
        await tx
          .insert(schema.project)
          .values({ id: '11111111-1111-4111-8111-111111111111', isDefault: true, position: 0 });
      });
      sourceApp = await bootOn(source.database, owner);
      destinationApp = await bootOn(destination.database, owner);
      moved = await moveAccount();
    });

    afterAll(async () => {
      await sourceApp.close();
      await destinationApp.close();
      await source.cleanup();
      await destination.cleanup();
    });

    it('[api-099] export pages every table as stored and each page parses as a board export row', async () => {
      const expected = countsOf(records);
      for (const table of ACCOUNT_TABLES) {
        const rows = await exportAll(sourceApp, table);
        expect(rows.length, table).toBe(expected[table] ?? 0);
        for (const row of rows) {
          const exportTable =
            table === 'shared_agents' ||
            table === 'link_rules' ||
            table === 'title_rules' ||
            table === 'setting'
              ? 'document'
              : table;
          expect(
            boardExportRecord.safeParse({ owner, table: exportTable, row }).success,
            table,
          ).toBe(true);
        }
      }
      const [exportedDirectory] = (await exportAll(sourceApp, 'directory')) as {
        lastUsedAt: string;
      }[];
      expect(exportedDirectory?.lastUsedAt).toBe('2026-03-02T11:30:00.000Z');
      const tasks = (await exportAll(sourceApp, 'task')) as { id: string; title: string }[];
      expect(tasks.find((row) => row.id === 't-parent')?.title).toBe(envelope('title-t-parent'));
    });

    it('[api-149] task rows carry the follow-up switch only when the export asks for it, live and from a snapshot', async () => {
      const asked = { withFollowUpStart: 'true' } as const;
      const snapshot = await takeSnapshot(sourceApp);
      try {
        for (const from of [undefined, snapshot]) {
          const plain = (await exportAll(sourceApp, 'task', from)) as Record<string, unknown>[];
          expect(plain.length).toBeGreaterThan(0);
          expect(plain.filter((row) => 'startsFollowUps' in row)).toEqual([]);
          const full = (await exportAll(sourceApp, 'task', from, asked)) as Record<
            string,
            unknown
          >[];
          expect(full.find((row) => row.id === 't-parent')?.startsFollowUps).toBe(true);
          expect(full.filter((row) => !('startsFollowUps' in row))).toEqual([]);
          expect(full).toEqual(
            plain.map((row, at) => ({ ...row, startsFollowUps: full[at]!.startsFollowUps })),
          );
        }
      } finally {
        await call(sourceApp, '/api/client/account/snapshot-release', { snapshot });
      }
    });

    it('[api-162] run rows carry their directory only when the export asks for it', async () => {
      const plain = (await exportAll(sourceApp, 'transcript_run')) as object[];
      expect(plain.length).toBeGreaterThan(0);
      expect(plain.filter((row) => 'directoryId' in row)).toEqual([]);
      const full = (await exportAll(sourceApp, 'transcript_run', undefined, {
        withRunDirectory: 'true',
      })) as object[];
      expect(full.filter((row) => !('directoryId' in row))).toEqual([]);
    });

    it('[api-190] project rows carry their run defaults only when the export asks for them, and an import keeps them', async () => {
      await source.database.withOwner(owner, (tx) =>
        tx
          .update(schema.project)
          .set({ defaultModel: 'opus', defaultEffort: 'high' })
          .where(eq(schema.project.id, PROJECT_SIDE)),
      );
      try {
        const plain = (await exportAll(sourceApp, 'project')) as object[];
        expect(plain.length).toBeGreaterThan(0);
        expect(plain.filter((row) => 'defaultModel' in row || 'defaultEffort' in row)).toEqual([]);
        const full = (await exportAll(sourceApp, 'project', undefined, {
          withRunDefaults: 'true',
        })) as Record<string, unknown>[];
        const side = full.find((row) => row.id === PROJECT_SIDE)!;
        expect(side).toMatchObject({ defaultModel: 'opus', defaultEffort: 'high' });

        const id = randomUUID();
        const answer = await call(destinationApp, '/api/client/account/import', {
          keyId: '0123456789abcdef',
          table: 'project',
          rows: [{ ...side, id }],
        });
        expect(answer.body).toMatchObject({ inserted: 1 });
        const [stored] = await destination.database.withOwner(owner, (tx) =>
          tx
            .select({ model: schema.project.defaultModel, effort: schema.project.defaultEffort })
            .from(schema.project)
            .where(eq(schema.project.id, id)),
        );
        expect(stored).toEqual({ model: 'opus', effort: 'high' });
      } finally {
        await source.database.withOwner(owner, (tx) =>
          tx
            .update(schema.project)
            .set({ defaultModel: null, defaultEffort: null })
            .where(eq(schema.project.id, PROJECT_SIDE)),
        );
      }
    });

    it('[api-197] task and schedule rows carry their engine only when the export asks for it', async () => {
      await source.database.withOwner(owner, async (tx) => {
        await tx.update(schema.task).set({ engine: 'codex' }).where(eq(schema.task.id, 't-parent'));
        await tx
          .update(schema.schedule)
          .set({ engine: 'claude:kimi' })
          .where(eq(schema.schedule.id, 's-base'));
      });
      try {
        for (const [table, id, engine] of [
          ['task', 't-parent', 'codex'],
          ['schedule', 's-base', 'claude:kimi'],
        ] as const) {
          const plain = (await exportAll(sourceApp, table)) as Record<string, unknown>[];
          expect(plain.length).toBeGreaterThan(0);
          expect(plain.filter((row) => 'engine' in row)).toEqual([]);
          const full = (await exportAll(sourceApp, table, undefined, {
            withEngine: 'true',
          })) as Record<string, unknown>[];
          expect(full.find((row) => row.id === id)?.engine).toBe(engine);
          expect(full.filter((row) => !('engine' in row))).toEqual([]);
        }
      } finally {
        await source.database.withOwner(owner, async (tx) => {
          await tx.update(schema.task).set({ engine: null });
          await tx.update(schema.schedule).set({ engine: null });
        });
      }
    });

    it('[api-182] epic rows carry their root task only when the export asks for it, and an import keeps it', async () => {
      const plain = (await exportAll(sourceApp, 'epic')) as object[];
      expect(plain.length).toBeGreaterThan(0);
      expect(plain.filter((row) => 'rootTaskId' in row)).toEqual([]);
      for (const app of [sourceApp, destinationApp]) {
        const [row] = await exportAll(app, 'epic', undefined, { withEpicRoot: 'true' });
        expect(row).toMatchObject({ id: EPIC_ID, rootTaskId: 't-parent' });
      }
    });

    it('[api-099] export follows its cursor across pages and refuses a cursor from another table', async () => {
      const before = (await exportAll(sourceApp, 'task')).length;
      await source.database.withOwner(owner, (tx) => tx.insert(schema.task).values(bulkTasks()));
      try {
        const rows = (await exportAll(sourceApp, 'task')) as { id: string }[];
        const ids = rows.map((row) => row.id);
        expect(ids).toHaveLength(before + 450);
        expect(new Set(ids).size).toBe(before + 450);
        expect(ids).toEqual([...ids].sort());
        const first = await call(sourceApp, '/api/client/account/export?table=task');
        const cursor = first.body.next as string;
        const wrong = await call(
          sourceApp,
          `/api/client/account/export?${new URLSearchParams({ table: 'transcript_event', cursor }).toString()}`,
        );
        expect(wrong.status).toBe(400);
      } finally {
        await source.database.withOwner(owner, (tx) =>
          tx.delete(schema.task).where(inArray(schema.task.id, BULK_IDS)),
        );
      }
    });

    const takeSnapshot = async (app: FastifyInstance): Promise<string> => {
      const answer = await call(app, '/api/client/account/snapshot', {});
      expect(answer.status).toBe(200);
      return answer.body.snapshot as string;
    };

    const snapshotPageOf = (app: FastifyInstance, snapshot: string, cursor?: string) =>
      call(
        app,
        `/api/client/account/export?${new URLSearchParams({
          table: 'task',
          snapshot,
          ...(cursor === undefined ? {} : { cursor }),
        }).toString()}`,
      );

    const RESTORED: readonly AccountTable[] = [
      'task',
      'task_dependency',
      'note',
      'transcript_run',
      'transcript_event',
    ];

    const restoreTasks = async (kept: Record<string, unknown[]>): Promise<void> => {
      for (const table of IMPORT_ORDER.filter((name) => RESTORED.includes(name))) {
        await call(sourceApp, '/api/client/account/import', {
          keyId: '0123456789abcdef',
          table,
          rows: kept[table],
        });
      }
      const asking = (kept.task as Record<string, unknown>[]).filter(
        (row) => typeof row.openQuestionNoteId === 'string',
      );
      await call(sourceApp, '/api/client/account/import', {
        keyId: '0123456789abcdef',
        table: 'task',
        rows: asking,
      });
    };

    it('[api-140] a snapshot holds the account as it stood when it was taken, whatever is written while it is read', async () => {
      const kept: Record<string, unknown[]> = {};
      for (const table of ACCOUNT_TABLES) kept[table] = await exportAll(sourceApp, table);
      const [side] = await source.database.withOwner(owner, (tx) =>
        tx
          .select({ position: schema.project.position })
          .from(schema.project)
          .where(eq(schema.project.id, PROJECT_SIDE)),
      );
      const snapshot = await takeSnapshot(sourceApp);
      try {
        await source.database.withOwner(owner, async (tx) => {
          await tx.delete(schema.task).where(eq(schema.task.id, 't-child'));
          await tx
            .update(schema.project)
            .set({ position: (side?.position ?? 0) + 7 })
            .where(eq(schema.project.id, PROJECT_SIDE));
          await tx.insert(schema.task).values(bulkTasks());
        });

        for (const table of ACCOUNT_TABLES) {
          expect(await exportAll(sourceApp, table, snapshot), table).toEqual(kept[table]);
        }

        const liveTasks = (await exportAll(sourceApp, 'task')) as { id: string }[];
        expect(liveTasks.map((row) => row.id)).not.toContain('t-child');
        expect(liveTasks.map((row) => row.id)).toContain('bulk-0449');
        expect((await exportAll(sourceApp, 'note')).length).toBeLessThan(kept.note!.length);
        const liveProjects = (await exportAll(sourceApp, 'project')) as {
          id: string;
          position: number;
        }[];
        expect(liveProjects.find((row) => row.id === PROJECT_SIDE)?.position).toBe(
          (side?.position ?? 0) + 7,
        );
      } finally {
        await source.database.withOwner(owner, async (tx) => {
          await tx.delete(schema.task).where(inArray(schema.task.id, BULK_IDS));
          await tx
            .update(schema.project)
            .set({ position: side?.position ?? 0 })
            .where(eq(schema.project.id, PROJECT_SIDE));
        });
        await restoreTasks(kept);
        await call(sourceApp, '/api/client/account/snapshot-release', { snapshot });
      }
    });

    it('[api-140] a snapshot of a table of several pages follows its cursor to the end, and a live cursor is refused', async () => {
      await source.database.withOwner(owner, (tx) => tx.insert(schema.task).values(bulkTasks()));
      let snapshot = '';
      try {
        snapshot = await takeSnapshot(sourceApp);
        const live = (await exportAll(sourceApp, 'task')) as { id: string }[];
        const ids: string[] = [];
        let pages = 0;
        let cursor: string | undefined;
        do {
          const page = await snapshotPageOf(sourceApp, snapshot, cursor);
          expect(page.status).toBe(200);
          ids.push(...(page.body.rows as { id: string }[]).map((row) => row.id));
          cursor = (page.body.next as string | null) ?? undefined;
          pages += 1;
        } while (cursor !== undefined);
        expect(pages).toBeGreaterThan(1);
        expect(ids).toEqual(live.map((row) => row.id));
        expect(new Set(ids).size).toBe(ids.length);

        const first = await call(sourceApp, '/api/client/account/export?table=task');
        const refused = await snapshotPageOf(sourceApp, snapshot, first.body.next as string);
        expect(refused.status).toBe(400);
      } finally {
        await source.database.withOwner(owner, (tx) =>
          tx.delete(schema.task).where(inArray(schema.task.id, BULK_IDS)),
        );
        if (snapshot !== '')
          await call(sourceApp, '/api/client/account/snapshot-release', { snapshot });
      }
    });

    it("[api-140] another owner finds no trace of a snapshot: it can neither read nor release another owner's", async () => {
      const snapshot = await takeSnapshot(sourceApp);
      const stranger = await bootOn(source.database, 'stranger');
      try {
        const read = await snapshotPageOf(stranger, snapshot);
        expect(read.status).toBe(404);
        expect(read.body).toMatchObject({ error: { code: 'not-found' } });
        const release = await call(stranger, '/api/client/account/snapshot-release', { snapshot });
        expect(release.status).toBe(200);
        expect((await snapshotPageOf(sourceApp, snapshot)).status).toBe(200);
      } finally {
        await stranger.close();
        await call(sourceApp, '/api/client/account/snapshot-release', { snapshot });
      }
    });

    it('[api-140] a released snapshot answers not found, and releasing it again succeeds', async () => {
      const snapshot = await takeSnapshot(sourceApp);
      expect((await snapshotPageOf(sourceApp, snapshot)).status).toBe(200);
      const released = await call(sourceApp, '/api/client/account/snapshot-release', { snapshot });
      expect(released.status).toBe(200);
      expect((await snapshotPageOf(sourceApp, snapshot)).status).toBe(404);
      const again = await call(sourceApp, '/api/client/account/snapshot-release', { snapshot });
      expect(again.status).toBe(200);
    });

    it('[api-140] a page that cannot be stored fails with an error that carries no row content', async () => {
      const failure = await source.database
        .withOwner('ghost', (tx) => storeSnapshot(tx, 'ghost'))
        .then(
          () => null,
          (error: unknown) => error as Error,
        );
      expect(failure?.message).toBe('could not store page 0 of task (code 23503)');
      expect(failure?.stack).not.toContain('params');
    });

    const expire = (snapshot: string, ownerId: string) =>
      source.database.withOwner(ownerId, (tx) =>
        tx
          .update(schema.accountExportPage)
          .set({ createdAt: new Date(Date.now() - SNAPSHOT_LIFETIME_MS - 60_000) })
          .where(eq(schema.accountExportPage.snapshot, snapshot)),
      );

    it('[api-140] the cleanup deletes a snapshot older than an hour and keeps a younger one', async () => {
      const stranger = await bootOn(source.database, 'stranger');
      const old = await takeSnapshot(sourceApp);
      const young = await takeSnapshot(stranger);
      try {
        await expire(old, owner);
        await runCleanup({
          database: source.database,
          events: createMemoryEvents(),
          clock: fixedClock(new Date()),
        });
        expect((await snapshotPageOf(sourceApp, old)).status).toBe(404);
        expect((await snapshotPageOf(stranger, young)).status).toBe(200);
      } finally {
        await call(stranger, '/api/client/account/snapshot-release', { snapshot: young });
        await stranger.close();
      }
    });

    it('[api-140] the cleanup deletes an expired snapshot of an owner whose archive pass fails', async () => {
      const snapshot = await takeSnapshot(sourceApp);
      try {
        await expire(snapshot, owner);
        const scopes = new Map<string, number>();
        const failing: Database = {
          ...source.database,
          withOwner: (scopeOwner, work, options) => {
            const count = (scopes.get(scopeOwner) ?? 0) + 1;
            scopes.set(scopeOwner, count);
            if (scopeOwner === owner && count === 2) throw new Error('archive pass failed');
            return source.database.withOwner(scopeOwner, work, options);
          },
        };
        const result = await runCleanup({
          database: failing,
          events: createMemoryEvents(),
          clock: fixedClock(new Date()),
        });
        expect(result.failures).toHaveLength(1);
        expect(result.failures[0]).toContain(`cleanup of ${owner} failed`);
        expect((await snapshotPageOf(sourceApp, snapshot)).status).toBe(404);
      } finally {
        await call(sourceApp, '/api/client/account/snapshot-release', { snapshot });
      }
    });

    it("[api-141] taking a snapshot deletes the owner's earlier one, which then answers not found, and another owner's snapshot is kept", async () => {
      const stranger = await bootOn(source.database, 'stranger');
      const strangers = await takeSnapshot(stranger);
      const earlier = await takeSnapshot(sourceApp);
      const later = await takeSnapshot(sourceApp);
      try {
        expect((await snapshotPageOf(sourceApp, earlier)).status).toBe(404);
        expect((await snapshotPageOf(sourceApp, later)).status).toBe(200);
        expect((await snapshotPageOf(stranger, strangers)).status).toBe(200);
      } finally {
        await call(sourceApp, '/api/client/account/snapshot-release', { snapshot: later });
        await call(stranger, '/api/client/account/snapshot-release', { snapshot: strangers });
        await stranger.close();
      }
    });

    it.skipIf(target.name !== 'postgres')(
      '[api-141] taking a snapshot does not wait for an earlier snapshot that another request is deleting',
      async () => {
        const earlier = await takeSnapshot(sourceApp);
        let release: () => void = () => undefined;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        let deleting: () => void = () => undefined;
        const deleted = new Promise<void>((resolve) => {
          deleting = resolve;
        });
        const releasing = source.database.withOwner(
          owner,
          async (tx) => {
            await tx
              .delete(schema.accountExportPage)
              .where(eq(schema.accountExportPage.owner, owner));
            deleting();
            await held;
          },
          { repeatableRead: true },
        );
        let timer: NodeJS.Timeout | undefined;
        try {
          await deleted;
          const taking = source.database.withOwner(owner, (tx) => storeSnapshot(tx, owner), {
            repeatableRead: true,
          });
          const outcome = await Promise.race([
            taking.then(
              (snapshot) => ({ snapshot }),
              (error: unknown) => ({ error }),
            ),
            new Promise<'blocked'>((resolve) => {
              timer = setTimeout(() => resolve('blocked'), 3_000);
            }),
          ]);
          expect(outcome, 'taking waited for the other request').not.toBe('blocked');
          expect(outcome).toHaveProperty('snapshot');
          release();
          await releasing;
          const { snapshot } = outcome as { snapshot: string };
          expect((await snapshotPageOf(sourceApp, snapshot)).status).toBe(200);
          await call(sourceApp, '/api/client/account/snapshot-release', { snapshot });
        } finally {
          clearTimeout(timer);
          release();
          await releasing.catch(() => undefined);
          await call(sourceApp, '/api/client/account/snapshot-release', { snapshot: earlier });
        }
      },
    );

    it('[api-140] a snapshot cursor outside 0 to 2,147,483,647, or not a whole number, is a bad request', async () => {
      const snapshot = await takeSnapshot(sourceApp);
      try {
        for (const forged of [2147483648, 3000000000, 1e300, -1, 1.5]) {
          const answer = await snapshotPageOf(sourceApp, snapshot, encodeCursor([forged]));
          expect(answer.status, String(forged)).toBe(400);
          expect(answer.body).toMatchObject({ error: { code: 'bad-request' } });
        }
        const last = await snapshotPageOf(sourceApp, snapshot, encodeCursor([2147483647]));
        expect(last.status).toBe(404);
      } finally {
        await call(sourceApp, '/api/client/account/snapshot-release', { snapshot });
      }
    });

    it('[api-099] import accepts rows only under the key id the account holds', async () => {
      const wrong = await call(destinationApp, '/api/client/account/import', {
        keyId: 'ffffffffffffffff',
        table: 'project',
        rows: [],
      });
      expect(wrong.status).toBe(403);
      const none = await call(sourceApp, '/api/client/account/import', {
        keyId: '0123456789abcdef',
        table: 'project',
        rows: [],
      });
      expect(none.status).toBe(200);
    });

    it('[api-100] moving every table keeps owner, key id, ids and a usable machine token on the other server', async () => {
      for (const { table, sent, answer } of moved.tables) {
        expect(answer.status, table).toBe(200);
        expect(answer.body, table).toMatchObject({ invalid: 0, orphaned: 0 });
        expect(Number(answer.body.inserted) + Number(answer.body.existing), table).toBe(sent);
      }
      expect(moved.pointing.sent).toBeGreaterThan(0);
      expect(moved.pointing.answer.body).toEqual({
        inserted: 0,
        existing: moved.pointing.sent,
        invalid: 0,
        orphaned: 0,
      });
      expect(await questionOf(destination.database, 't-child')).toBe(
        await questionOf(source.database, 't-child'),
      );
      expect(await questionOf(destination.database, 't-child')).toBe('n-question');

      expect(await taskIds(destination.database, owner)).toEqual(
        await taskIds(source.database, owner),
      );

      const machine = await destination.database.withSystem((system) =>
        system.lookupMachine(tokenHashOf('mover', 0)),
      );
      expect(machine).toMatchObject({ owner, machineId: 'alpha', actsAsOwner: true });
      const seenOn = async (database: Database) =>
        database.withOwner(owner, async (tx) =>
          (
            await tx
              .select({ at: schema.task.proposalSeenAt })
              .from(schema.task)
              .where(eq(schema.task.id, 't-unassigned'))
          )[0]?.at?.toISOString(),
        );
      expect(await seenOn(source.database)).toBe('2026-03-01T10:00:00.000Z');
      expect(await seenOn(destination.database)).toBe('2026-03-01T10:00:00.000Z');
      const epicOf = async (database: Database) =>
        database.withOwner(
          owner,
          async (tx) =>
            (
              await tx
                .select({ epicId: schema.task.epicId })
                .from(schema.task)
                .where(eq(schema.task.id, 't-child'))
            )[0]?.epicId,
        );
      expect(await epicOf(source.database)).toBe(EPIC_ID);
      expect(await epicOf(destination.database)).toBe(EPIC_ID);
      const [switched] = await destination.database.withOwner(owner, (tx) =>
        tx
          .select({ on: schema.task.startsFollowUps })
          .from(schema.task)
          .where(eq(schema.task.id, 't-parent')),
      );
      expect(switched?.on).toBe(true);
      const projects = await destination.database.withOwner(owner, (tx) =>
        tx.select().from(schema.project),
      );
      expect(projects.filter((row) => row.isDefault).map((row) => row.id)).toEqual([
        PROJECT_DEFAULT,
      ]);
      const [user] = await destination.database.withOwner(owner, (tx) =>
        tx.select().from(schema.appUser),
      );
      expect(user?.keyId).toBe('0123456789abcdef');
    });

    it('[api-099] a repeated import inserts nothing and counts every row as existing', async () => {
      const rows = await exportAll(sourceApp, 'task');
      const again = await call(destinationApp, '/api/client/account/import', {
        keyId: '0123456789abcdef',
        table: 'task',
        rows,
      });
      expect(again.body).toEqual({ inserted: 0, existing: rows.length, invalid: 0, orphaned: 0 });
    });

    it('[api-099] a task sent again with another updatedAt keeps its open question empty', async () => {
      const rows = (await exportAll(sourceApp, 'task')) as Record<string, unknown>[];
      const child = rows.find((row) => row.id === 't-child')!;
      await setQuestion(destination.database, 't-child', null);
      try {
        const answer = await call(destinationApp, '/api/client/account/import', {
          keyId: '0123456789abcdef',
          table: 'task',
          rows: [{ ...child, updatedAt: '2026-01-01T00:00:00.000Z' }],
        });
        expect(answer.body).toEqual({ inserted: 0, existing: 1, invalid: 0, orphaned: 0 });
        expect(await questionOf(destination.database, 't-child')).toBeNull();
      } finally {
        await setQuestion(destination.database, 't-child', 'n-question');
      }
    });

    it('[api-099] a task sent again naming a note that is not its question keeps its open question empty', async () => {
      const rows = (await exportAll(sourceApp, 'task')) as Record<string, unknown>[];
      const child = rows.find((row) => row.id === 't-child')!;
      await setQuestion(destination.database, 't-child', null);
      try {
        const answer = await call(destinationApp, '/api/client/account/import', {
          keyId: '0123456789abcdef',
          table: 'task',
          rows: [{ ...child, openQuestionNoteId: 'n-answer' }],
        });
        expect(answer.body).toEqual({ inserted: 0, existing: 1, invalid: 0, orphaned: 0 });
        expect(await questionOf(destination.database, 't-child')).toBeNull();
      } finally {
        await setQuestion(destination.database, 't-child', 'n-question');
      }
    });

    it("[api-099] a task sent again naming another task's question keeps its open question empty", async () => {
      const rows = (await exportAll(sourceApp, 'task')) as Record<string, unknown>[];
      const parent = rows.find((row) => row.id === 't-parent')!;
      expect(await questionOf(destination.database, 't-parent')).toBeNull();
      try {
        const answer = await call(destinationApp, '/api/client/account/import', {
          keyId: '0123456789abcdef',
          table: 'task',
          rows: [{ ...parent, openQuestionNoteId: 'n-question' }],
        });
        expect(answer.body).toEqual({ inserted: 0, existing: 1, invalid: 0, orphaned: 0 });
        expect(await questionOf(destination.database, 't-parent')).toBeNull();
      } finally {
        await setQuestion(destination.database, 't-parent', null);
      }
    });

    it('[api-099] an import announces a task change to the owner', async () => {
      const events = createMemoryEvents();
      const app = await bootOn(destination.database, owner, undefined, events);
      const seen: string[] = [];
      await events.subscribe(owner, (message) => seen.push(message.kind));
      const answer = await call(app, '/api/client/account/import', {
        keyId: '0123456789abcdef',
        table: 'task',
        rows: await exportAll(sourceApp, 'task'),
      });
      await app.close();
      expect(answer.status).toBe(200);
      expect(seen).toContain('tasks');
    });

    it('[api-099] rows that break the format or point at a missing parent are counted, not inserted', async () => {
      const [good] = (await exportAll(sourceApp, 'task_pr')) as Record<string, unknown>[];
      let answer: Answer;
      try {
        answer = await call(destinationApp, '/api/client/account/import', {
          keyId: '0123456789abcdef',
          table: 'task_pr',
          rows: [
            { ...good, id: 'pr-orphan', taskId: 'nowhere' },
            { ...good, id: 'pr-invalid', pr: 'not sealed' },
            { ...good, id: 'pr-fine' },
          ],
        });
      } finally {
        await destination.database.withOwner(owner, (tx) =>
          tx.delete(schema.taskPr).where(eq(schema.taskPr.id, 'pr-fine')),
        );
      }
      expect(answer.body).toEqual({ inserted: 1, existing: 0, invalid: 1, orphaned: 1 });

      const tasks = (await exportAll(sourceApp, 'task')) as Record<string, unknown>[];
      const inEpic = tasks.find((row) => row.id === 't-child');
      const epicRows = await call(destinationApp, '/api/client/account/import', {
        keyId: '0123456789abcdef',
        table: 'task',
        rows: [
          { ...inEpic, id: 't-epic-missing', epicId: randomUUID() },
          { ...inEpic, id: 't-epic-elsewhere', projectId: randomUUID() },
        ],
      });
      expect(epicRows.body).toEqual({ inserted: 0, existing: 0, invalid: 0, orphaned: 2 });

      const [edge] = (await exportAll(sourceApp, 'task_dependency')) as Record<string, unknown>[];
      const dependencyRows = await call(destinationApp, '/api/client/account/import', {
        keyId: '0123456789abcdef',
        table: 'task_dependency',
        rows: [
          { ...edge, blockerId: 'nowhere' },
          { ...edge, taskId: 't-parent', blockerId: 't-parent' },
        ],
      });
      expect(dependencyRows.body).toEqual({ inserted: 0, existing: 0, invalid: 1, orphaned: 1 });
    });

    it('[api-099] a session device cannot be imported', async () => {
      const [device] = (await exportAll(sourceApp, 'device')) as Record<string, unknown>[];
      const answer = await call(destinationApp, '/api/client/account/import', {
        keyId: '0123456789abcdef',
        table: 'device',
        rows: [{ ...device, keyId: '1111111111111111', kind: 'session' }],
      });
      expect(answer.body).toMatchObject({ inserted: 0, invalid: 1 });
    });
  });
});

describe.each(TARGETS)('account summary and delete on $name', (target) => {
  describe.skipIf(!target.enabled)('', () => {
    const owner = 'leaver';
    let opened: OpenedTarget;
    let app: FastifyInstance;

    const post = async (url: string, payload: unknown) => {
      const answer = await app.inject({
        method: 'POST',
        url,
        headers: CLIENT_HEADERS,
        payload: JSON.stringify(payload),
      });
      return { status: answer.statusCode, body: answer.json() as Record<string, unknown> };
    };

    beforeAll(async () => {
      opened = await target.open();
      await importFrom(opened.database, [
        ...syntheticRecords({ owner }),
        ...syntheticRecords({ owner: 'bystander' }),
      ]);
      app = await bootOn(opened.database, owner);
    });

    afterAll(async () => {
      await app.close();
      await opened.cleanup();
    });

    it('[api-099] the summary counts what the account holds', async () => {
      const answer = await app.inject({
        method: 'GET',
        url: '/api/client/account/summary',
        headers: CLIENT_HEADERS,
      });
      const expected = countsOf(syntheticRecords({ owner }));
      expect(answer.statusCode).toBe(200);
      expect(answer.json()).toMatchObject({
        tasks: expected.task,
        schedules: expected.schedule,
        machines: expected.machine,
        notes: expected.note,
        taskPrs: expected.task_pr,
        projects: expected.project,
        directories: expected.directory,
        transcriptRuns: expected.transcript_run,
        transcriptEvents: expected.transcript_event,
      });
    });

    it('[api-099] delete refuses a username that is not the signed-in one', async () => {
      const answer = await post('/api/client/account/delete', { username: 'someone-else' });
      expect(answer.status).toBe(403);
      expect(await holds(opened.database, owner)).toBe(true);
    });
  });
});

describe.each(TARGETS)('account delete on $name', (target) => {
  describe.skipIf(!target.enabled)('', () => {
    const owner = 'leaver';
    let opened: OpenedTarget;
    let app: FastifyInstance;
    const events = createMemoryEvents();

    const post = async (url: string, payload: unknown) => {
      const answer = await app.inject({
        method: 'POST',
        url,
        headers: CLIENT_HEADERS,
        payload: JSON.stringify(payload),
      });
      return { status: answer.statusCode, body: answer.json() as Record<string, unknown> };
    };

    beforeAll(async () => {
      opened = await target.open();
      await importFrom(opened.database, [
        ...syntheticRecords({ owner }),
        ...syntheticRecords({ owner: 'bystander' }),
      ]);
      app = await bootOn(opened.database, owner, undefined, events);
    });

    afterAll(async () => {
      await app.close();
      await opened.cleanup();
    });

    it('[api-099] delete removes every row of the owner and none of another owner', async () => {
      const others = await taskIds(opened.database, 'bystander');
      expect(others.length).toBeGreaterThan(0);
      expect((await post('/api/client/account/snapshot', {})).status).toBe(200);
      expect(
        await opened.database.withOwner(owner, (tx) => tx.$count(schema.accountExportPage)),
      ).toBeGreaterThan(0);
      const seen: string[] = [];
      await events.subscribe(owner, (message) => seen.push(message.kind));
      const answer = await post('/api/client/account/delete', { username: owner });
      expect(answer.status).toBe(200);
      expect(seen).toContain('revoked');
      expect(await holds(opened.database, owner)).toBe(false);
      for (const table of [
        schema.task,
        schema.schedule,
        schema.note,
        schema.machine,
        schema.project,
        schema.directory,
        schema.document,
        schema.transcriptRun,
        schema.transcriptEvent,
        schema.clientKey,
        schema.session,
        schema.accountExportPage,
      ])
        expect(
          await opened.database.withOwner(owner, (tx) => tx.$count(table)),
          String(table),
        ).toBe(0);
      expect(await taskIds(opened.database, 'bystander')).toEqual(others);
    });
  });
});
