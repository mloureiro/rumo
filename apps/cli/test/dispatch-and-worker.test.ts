import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FEATURES } from '@rumo/contract';
import { bindings } from '@rumo/sealing';
import { describe, expect, it, vi } from 'vitest';

import { buildContext } from '../src/commands/context.js';
import { sealedNote } from '../src/commands/tasks/notes.js';
import { stampLines } from '../src/commands/stamped.js';
import { loadDispatchConfig } from '../src/dispatch/config.js';
import type { TickEnv } from '../src/dispatch/env.js';
import { runDispatch } from '../src/dispatch/run.js';
import { dropFinishedWatches } from '../src/dispatch/waits.js';
import { acquireTickLock } from '../src/dispatch/lock.js';
import { runListener } from '../src/dispatch/listen.js';
import {
  decideStale,
  nextPauseAt,
  planPauses,
  planStarts,
  type LaneRun,
} from '../src/dispatch/plan.js';
import { reachedWindows, usageDocument } from '../src/dispatch/usage.js';
import { feedIdOf } from '../src/feeds/ids.js';
import { readFeedState } from '../src/feeds/store.js';
import { createRunFiles, systemProcessOps } from '../src/shutdown/index.js';
import { openSession } from '../src/transport/session.js';
import { writePendingMigration } from '../src/update/migrations.js';
import { runWatchUnit } from '../src/watch/run.js';
import { scanWatches, touchHeartbeat, type ScanDeps } from '../src/watch/scan.js';
import { WatchStore, type WatchDef, type WatchEvent } from '../src/watch/store.js';
import { NOT_MARKED_DONE } from '../src/worker/messages.js';
import { createOutbox } from '../src/worker/outbox.js';
import { readProbes } from '../src/worker/engines/probe-store.js';
import { runWorker } from '../src/worker/run.js';
import type { ApiStub } from './support/api-stub.js';
import { useRig, type Rig } from './support/harness.js';
import { tmpDir } from './support/files.js';

const DIR = '11111111-1111-4111-8111-111111111111';
const TIME = String.raw`\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z `;
const STAMPED = new RegExp(`^${TIME}`);

const rig = useRig();
const PROCESS = { RUMO_WORKER_SPAWN: 'process' } as const;

async function until(ready: () => boolean | Promise<boolean>, what: string, ms = 5_000) {
  const deadline = Date.now() + ms;
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function contextOf(rigged: Rig) {
  return buildContext(rigged.cli.test.rt, {});
}

async function noteTexts(stub: ApiStub, taskId: string): Promise<string[]> {
  return Promise.all(
    (stub.notes.get(taskId) ?? []).map((note) =>
      note.author === 'server'
        ? Promise.resolve(note.body)
        : stub.open(
            bindings.note({ field: 'note.body', taskId, author: note.author, kind: note.kind }),
            note.body,
          ),
    ),
  );
}

function ticksSeen(stub: ApiStub): number {
  return stub.seen.filter((request) => request.path === '/api/machine/version').length;
}

function future(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

const lane = (name: string, borrowed = false, startedMinutesAgo = 0): LaneRun => ({
  task: `t-${name}-${borrowed ? 'b' : 'o'}-${startedMinutesAgo}`,
  lane: name,
  borrowed,
  startedAt: new Date(Date.now() - startedMinutesAgo * 60_000),
  pauseRequested: false,
});

function watchOf(task: string, name: string, id: string): WatchDef {
  return {
    id,
    name,
    task,
    createdAt: new Date().toISOString(),
    deadline: future(60),
    everyMs: 60_000,
    source: { kind: 'command', command: 'true', cwd: '/tmp' },
  };
}

function eventOf(task: string): WatchEvent {
  return {
    id: 'e1',
    task,
    name: 'ci',
    at: new Date().toISOString(),
    kind: 'event',
    text: 'CI passed',
  };
}

const LANES = [
  { name: 'deep', slots: 1, default: false },
  { name: 'quick', slots: 2, default: true },
] as const;

function linesOf(text: string): string[] {
  return text.split('\n').filter(Boolean);
}

describe('times in the logs', () => {
  const unreachable: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));

  it.each([['dispatch'], ['listen'], ['watch'], ['worker', 'taskAAAA']])(
    '[cli-124] every line of internal %s starts with the UTC time',
    async (...unit) => {
      const stop = new AbortController();
      const rigged = await rig({ env: PROCESS, fetch: unreachable, interrupt: stop.signal });
      const output = () => rigged.cli.stdout() + rigged.cli.stderr();
      const done = rigged.cli.run('internal', ...unit);
      await until(() => output() !== '', 'a line');
      stop.abort();
      expect(await done).toBe(unit[0] === 'dispatch' || unit[0] === 'worker' ? 1 : 0);
      for (const line of linesOf(output())) {
        expect(line).toMatch(STAMPED);
        expect(line.replace(STAMPED, '')).not.toMatch(STAMPED);
      }
    },
  );

  it('[cli-124] each line of a message with several lines has the time', async () => {
    const rigged = await rig({ env: PROCESS });
    stampLines(contextOf(rigged)).out('first\nsecond');
    expect(rigged.cli.stdout()).toMatch(new RegExp(`^${TIME}first\n${TIME}second\n$`));
  });

  it('[cli-124] a tick says how long it took', async () => {
    const rigged = await rig({ env: PROCESS });
    expect(await rigged.cli.run('internal', 'dispatch')).toBe(0);
    expect(rigged.cli.stdout()).toMatch(new RegExp(`^${TIME}TICK .* ms=\\d+$`, 'm'));
  });

  it('[cli-124] a dry run of the tick has no times', async () => {
    const rigged = await rig({ env: PROCESS });
    expect(await rigged.cli.run('internal', 'dispatch', '--dry-run')).toBe(0);
    expect(rigged.cli.stdout()).toMatch(/^TICK /m);
    for (const line of linesOf(rigged.cli.stdout())) expect(line).not.toMatch(STAMPED);
  });
});

describe('lane planning', () => {
  it('[cli-067] every lane takes its own work first, then lanes with free slots borrow', () => {
    const starts = planStarts({
      lanes: LANES,
      running: [],
      candidates: [
        { id: 'a', ownLane: 'deep' },
        { id: 'b', ownLane: 'deep' },
        { id: 'c', ownLane: 'deep' },
        { id: 'd', ownLane: 'quick' },
      ],
    });
    expect(starts).toEqual([
      { task: 'a', lane: 'deep', borrowed: false },
      { task: 'd', lane: 'quick', borrowed: false },
      { task: 'b', lane: 'quick', borrowed: true },
    ]);
  });

  it('[cli-067] a full lane with its own work waiting pauses the borrowed run that started last, after the configured minutes', () => {
    const own = lane('deep');
    const early = lane('deep', true, 20);
    const late = lane('deep', true, 8);
    const input = {
      lanes: [{ name: 'deep', slots: 3, default: true }],
      running: [own, early, late],
      waitingOwn: new Map([['deep', 1]]),
      now: new Date(),
      pauseAfterMinutes: 5,
    };
    expect(planPauses(input).map((run) => run.task)).toEqual([late.task]);
    expect(planPauses({ ...input, pauseAfterMinutes: 10 }).map((run) => run.task)).toEqual([
      early.task,
    ]);
    expect(planPauses({ ...input, waitingOwn: new Map() })).toEqual([]);
    expect(
      planPauses({ ...input, running: [own, { ...early, pauseRequested: true }, late] }),
    ).toEqual([]);
    const soon = nextPauseAt({ ...input, pauseAfterMinutes: 10 });
    expect(soon?.getTime()).toBeGreaterThan(Date.now());
  });
});

describe('the sweep decision', () => {
  const base = {
    workerAlive: true,
    startedAt: new Date(Date.now() - 60_000),
    lastActive: undefined,
    now: new Date(),
    limits: { inactivityMinutes: 15, maxRunHours: 6 },
    afterGap: false,
  };

  it('[cli-066] a worker that is gone is stale at once; one that works is not', () => {
    expect(decideStale({ ...base, workerAlive: false })).toMatchObject({
      stale: true,
      stopWorker: false,
    });
    expect(decideStale(base)).toEqual({ stale: false });
  });

  it('[cli-066] quiet time and the maximum run time make a live worker stale, quiet time not after a sleep', () => {
    const quiet = { ...base, startedAt: new Date(Date.now() - 30 * 60_000) };
    expect(decideStale(quiet)).toMatchObject({ stale: true, stopWorker: true });
    expect(decideStale({ ...quiet, afterGap: true })).toEqual({ stale: false });
    const long = { ...base, startedAt: new Date(Date.now() - 7 * 3_600_000) };
    expect(decideStale({ ...long, afterGap: true })).toMatchObject({ stale: true });
  });
});

describe('usage windows', () => {
  it('[cli-068] a window counts only until it resets and only at or over its limit', () => {
    const now = new Date();
    const usage = {
      fiveHour: { utilization: 0.9, resetsAt: future(30), seenAt: now.toISOString() },
      sevenDay: {
        utilization: 0.99,
        resetsAt: new Date(now.getTime() - 1).toISOString(),
        seenAt: '',
      },
    };
    const limits = { fiveHour: 80, sevenDay: 90, priority: 'high' } as const;
    expect(reachedWindows({ limits, usage, now }).map((entry) => entry.window)).toEqual([
      'fiveHour',
    ]);
    expect(reachedWindows({ limits: { ...limits, fiveHour: 95 }, usage, now })).toEqual([]);
  });

  describe('the usage document', () => {
    const now = new Date('2026-11-25T12:00:00.000Z');
    const seenAt = now.toISOString();
    const limits = { fiveHour: 80, sevenDay: 90, priority: 'high' } as const;
    const stored = {
      fiveHour: { utilization: 0.97, resetsAt: '2026-11-25T14:00:00.000Z', seenAt },
      sevenDay: { utilization: 0.93, resetsAt: '2026-11-25T18:00:00.000Z', seenAt },
    };
    const codex = {
      stored: { fiveHour: { utilization: 0.85, resetsAt: '2026-11-25T15:00:00.000Z', seenAt } },
      reached: reachedWindows({
        limits,
        usage: { fiveHour: { utilization: 0.85, resetsAt: '2026-11-25T15:00:00.000Z', seenAt } },
        now,
      }),
      held: ['t3'],
    };
    const status = {
      limits,
      stored,
      reached: reachedWindows({ limits, usage: stored, now }),
      held: ['t1'],
      open: ['t2'],
    };
    const golden = (): Record<string, unknown> =>
      JSON.parse(
        readFileSync(path.join(import.meta.dirname, 'fixtures/usage-document.json'), 'utf8'),
      ) as Record<string, unknown>;

    it('[cli-223] a machine with a Codex reading adds engines.codex with its own windows, reached list and held tasks to the shape the web client is tested against', () => {
      expect(usageDocument({ ...status, engines: { codex } })).toBe(JSON.stringify(golden()));
    });

    it('[cli-223] a Claude-only machine keeps its top level and says engine claude, with no engines key', () => {
      const claudeOnly = Object.fromEntries(
        Object.entries(golden()).filter(([key]) => key !== 'engines'),
      );
      expect(usageDocument(status)).toBe(JSON.stringify(claudeOnly));
      expect(
        usageDocument({ ...status, engines: { codex: { stored: {}, reached: [], held: [] } } }),
      ).toBe(JSON.stringify(claudeOnly));
    });
  });
});

describe('the tick lock', () => {
  it('[cli-064] a held lock answers exit 75 and a finished tick frees it', async () => {
    const rigged = await rig({ env: PROCESS });
    const { dirs } = contextOf(rigged);
    const lock = acquireTickLock(dirs.run);
    expect(lock).not.toBeNull();
    expect(await rigged.cli.run('internal', 'dispatch')).toBe(75);
    expect(ticksSeen(rigged.stub)).toBe(0);
    lock?.release();
    expect(await rigged.cli.run('internal', 'dispatch')).toBe(0);
    expect(acquireTickLock(dirs.run)).not.toBeNull();
  });

  it('[cli-064] a lock left by a process that is gone is taken over', async () => {
    const rigged = await rig({ env: PROCESS });
    const { dirs } = contextOf(rigged);
    mkdirSync(dirs.run, { recursive: true });
    writeFileSync(path.join(dirs.run, 'dispatch.tick'), '2147483646');
    expect(await rigged.cli.run('internal', 'dispatch')).toBe(0);
  });

  it('[cli-064] a fresh lock whose pid is not written yet is still held', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'board-lock-'));
    writeFileSync(path.join(dir, 'dispatch.tick'), '');
    expect(acquireTickLock(dir)).toBeNull();
  });

  it('[cli-064] a tick that passes its limit answers 124 and frees the lock', async () => {
    const hanging: typeof fetch = (input, init) =>
      String(input).includes('list-tasks')
        ? new Promise<Response>(() => undefined)
        : fetch(input, init);
    const rigged = await rig({ env: PROCESS, fetch: hanging });
    const ctx = contextOf(rigged);
    const exits: number[] = [];
    await expect(
      runDispatch(ctx, {
        limitMs: 100,
        hardStopMs: 50,
        hardExit: (code) => exits.push(code),
      }),
    ).rejects.toMatchObject({ exitCode: 124 });
    expect(rigged.cli.stdout()).toContain('tick stopped after');
    expect(acquireTickLock(ctx.dirs.run)).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(exits).toEqual([124]);
  });

  it('[cli-082] the internal commands refuse inside a run and on another platform', async () => {
    const inRun = await rig({ env: { ...PROCESS, RUMO_TASK: 'taskAAAA' } });
    expect(await inRun.cli.run('internal', 'dispatch')).toBe(1);
    expect(inRun.cli.stderr()).toContain('cannot run inside a board run');
    const windows = await rig({ env: PROCESS, platform: 'win32' });
    for (const command of ['dispatch', 'listen', 'watch']) {
      windows.cli.reset();
      expect(await windows.cli.run('internal', command)).toBe(1);
      expect(windows.cli.stderr()).toContain('needs Linux or macOS');
    }
  });
});

describe('dispatch tick', () => {
  it('[cli-064] claims a todo task, starts its worker and leaves a start note', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    await stub.addTask({ id: 'taskAAAA', status: 'todo' });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.tasks.get('taskAAAA')).toMatchObject({
      status: 'running',
      machine: 'test-machine',
    });
    expect(cli.test.detachedCalls).toHaveLength(1);
    const call = cli.test.detachedCalls[0];
    expect(call?.args.slice(-3)).toEqual(['internal', 'worker', 'taskAAAA']);
    expect(call?.options.env.RUMO_TASK).toBeUndefined();
    expect(ticksSeen(stub)).toBe(1);
    expect((await noteTexts(stub, 'taskAAAA'))[0]).toBe('Started in the general lane.');
    expect(cli.stdout()).toContain('STARTED taskAAAA');
  });

  it('[cli-064] claims nothing and asks for nothing while a migration is pending', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    await stub.addTask({ id: 'taskAAAA', status: 'todo' });
    writePendingMigration(contextOf(rigged).dirs.state, {
      from: '0.0.0',
      to: '0.0.1',
      backup: '',
      done: [],
    });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(cli.stdout()).toContain('MIGRATION');
    expect(stub.tasks.get('taskAAAA')?.status).toBe('todo');
    expect(ticksSeen(stub)).toBe(0);
  });

  it.each([
    { server: 'with', features: FEATURES, status: 'running' },
    {
      server: 'without',
      features: FEATURES.filter((feature) => feature !== 'follow-up-start'),
      status: 'todo',
    },
  ])(
    '[cli-120] an agent task in Todo is $status after a tick $server follow-up-start',
    async ({ features, status }) => {
      const { stub, cli } = await rig({ env: PROCESS, board: { features } });
      await stub.addTask({ id: 'agentAAA', status: 'todo', createdBy: 'agent' });
      expect(await cli.run('internal', 'dispatch')).toBe(0);
      expect(stub.tasks.get('agentAAA')?.status).toBe(status);
    },
  );

  it('[cli-064] skips what is not for this machine', async () => {
    const { stub, cli } = await rig({ env: PROCESS });
    await stub.addTask({
      id: 'pinnedAA',
      status: 'todo',
      machine: 'other',
      directoryId: '11111111-1111-4111-8111-111111111111',
    });
    await stub.addTask({ id: 'laterAAA', status: 'todo', notBefore: future(60) });
    await stub.addTask({ id: 'readyAAA', status: 'todo' });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.tasks.get('readyAAA')?.status).toBe('running');
    for (const id of ['pinnedAA', 'laterAAA']) {
      expect(stub.tasks.get(id)?.status).toBe('todo');
    }
    expect(cli.stdout()).toContain('SKIP pinnedAA pinned to other');
  });

  it('[cli-067] a task takes the lane it asks for, and borrows a free one when its own is full', async () => {
    const rigged = await rig({
      env: PROCESS,
      config:
        'machine: test-machine\nlanes:\n  deep:\n    slots: 1\n  quick:\n    slots: 1\n    default: true\n',
    });
    const { stub, cli } = rigged;
    for (const id of ['deepAAAA', 'deepBBBB']) {
      await stub.addTask({ id, status: 'todo' });
      stub.patch(id, { requestedLane: 'deep' });
    }
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    const { dirs } = contextOf(rigged);
    const record = (task: string) =>
      JSON.parse(readFileSync(path.join(dirs.run, `${task}.lane`), 'utf8')) as Record<
        string,
        unknown
      >;
    expect(record('deepAAAA')).toMatchObject({ lane: 'deep', borrowed: false });
    expect(record('deepBBBB')).toMatchObject({ lane: 'quick', borrowed: true });
    expect(cli.stdout()).toContain('STARTED deepBBBB lane=quick borrowed');
    expect((await noteTexts(stub, 'deepBBBB'))[0]).toBe('Started in the quick lane, borrowed.');
  });

  it('[cli-067] a lane that does not exist here sends the task to the default lane', async () => {
    const { stub, cli } = await rig({ env: PROCESS });
    await stub.addTask({ id: 'taskAAAA', status: 'todo' });
    stub.patch('taskAAAA', { requestedLane: 'nowhere' });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(cli.stdout()).toContain('lane nowhere -> general (no such lane here)');
  });

  it('[cli-068] under a reached limit only work at or above the configured priority starts, and the board is told', async () => {
    const rigged = await rig({
      env: PROCESS,
      config: 'machine: test-machine\nusageLimits:\n  fiveHour: 80\n  priority: high\n',
    });
    const { stub, cli } = rigged;
    writeFileSync(
      path.join(
        (() => {
          const { dirs } = contextOf(rigged);
          mkdirSync(dirs.state, { recursive: true });
          return dirs.state;
        })(),
        'usage.json',
      ),
      JSON.stringify({
        fiveHour: { utilization: 0.9, resetsAt: future(60), seenAt: new Date().toISOString() },
      }),
    );
    await stub.addTask({ id: 'urgentAA', status: 'todo', priority: 'urgent' });
    await stub.addTask({ id: 'lowAAAAA', status: 'todo', priority: 'low' });
    await stub.addTask({ id: 'pinnedAA', status: 'todo', priority: 'urgent' });
    stub.patch('pinnedAA', {
      machine: 'other-machine',
      directoryId: '11111111-1111-4111-8111-111111111111',
    });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.tasks.get('urgentAA')?.status).toBe('running');
    expect(stub.tasks.get('lowAAAAA')?.status).toBe('todo');
    expect(cli.stdout()).toMatch(/HOLD 1 task\(s\) below high: 5-hour usage 90%/);
    const [sent] = stub.bodies('set-usage');
    const document = JSON.parse(
      await stub.open(
        bindings.machineDocument('machine.usage', 'test-machine'),
        sent?.usage as string,
      ),
    ) as {
      heldTasks: string[];
      openTasks: string[];
    };
    expect(document.heldTasks).toEqual(['lowAAAAA']);
    expect(document.openTasks).toEqual(['urgentAA']);
  });

  it('[web-054] a tick publishes the skills of the Claude config folder as the machine catalog, once', async () => {
    const config = mkdtempSync(path.join(os.tmpdir(), 'board-claude-'));
    mkdirSync(path.join(config, 'skills', 'alpha'), { recursive: true });
    writeFileSync(
      path.join(config, 'skills', 'alpha', 'SKILL.md'),
      '---\nname: alpha\ndescription: The alpha skill\n---\n\nUse alpha.\n',
    );
    mkdirSync(path.join(config, 'skills', 'bare'), { recursive: true });
    writeFileSync(path.join(config, 'skills', 'bare', 'SKILL.md'), 'no front matter\n');
    const { stub, cli } = await rig({ env: { ...PROCESS, CLAUDE_CONFIG_DIR: config } });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    const [sent] = stub.bodies('set-catalog');
    const document = JSON.parse(
      await stub.open(
        bindings.machineDocument('machine.catalog', 'test-machine'),
        sent?.catalog as string,
      ),
    ) as { skills: { name: string; description: string | null }[] };
    expect(document.skills).toEqual([
      { name: 'alpha', description: 'The alpha skill' },
      { name: 'bare', description: null },
    ]);
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('set-catalog')).toHaveLength(1);
  });

  type Listed = { name: string; description: string | null };
  type CatalogDoc = { skills: Listed[]; dirs: Record<string, Listed[]> };

  function put(file: string, text: string): void {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }

  const skillText = (description: string, extra = '') =>
    `---\ndescription: ${description}\n${extra}---\n\nBody\n`;

  function installPlugin(config: string, entries: Record<string, unknown[]>): void {
    put(
      path.join(config, 'plugins', 'installed_plugins.json'),
      JSON.stringify({ version: 2, plugins: entries }),
    );
  }

  async function publishedCatalog(
    config: string,
    directories: readonly string[] = [],
  ): Promise<CatalogDoc> {
    const dirsYaml = directories
      .map(
        (directory, index) =>
          `  - id: 11111111-1111-4111-8111-11111111111${index}\n    path: ${directory}\n`,
      )
      .join('');
    const { stub, cli } = await rig({
      env: { ...PROCESS, CLAUDE_CONFIG_DIR: config },
      config: `machine: test-machine\n${directories.length > 0 ? `dirs:\n${dirsYaml}` : ''}`,
    });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    const [sent] = stub.bodies('set-catalog');
    return JSON.parse(
      await stub.open(
        bindings.machineDocument('machine.catalog', 'test-machine'),
        sent?.catalog as string,
      ),
    ) as CatalogDoc;
  }

  const tempDir = (prefix: string) => mkdtempSync(path.join(os.tmpdir(), prefix));

  it('[cli-148] the catalog lists the skills and commands of the enabled plugins as plugin:name, from the install path recorded for the user', async () => {
    const config = tempDir('board-claude-');
    const live = tempDir('plugin-live-');
    const unlisted = tempDir('plugin-unlisted-');
    put(
      path.join(config, 'settings.json'),
      JSON.stringify({
        enabledPlugins: { 'p@market': true, 'off@market': false, 'ghost@market': true },
      }),
    );
    installPlugin(config, {
      'p@market': [{ scope: 'user', installPath: live }],
      'off@market': [{ scope: 'user', installPath: unlisted }],
    });
    put(path.join(live, 'skills', 's', 'SKILL.md'), skillText('Plugin skill'));
    put(
      path.join(live, 'skills', 'hidden', 'SKILL.md'),
      skillText('No', 'user-invocable: false\n'),
    );
    put(path.join(live, 'commands', 'c.md'), skillText('Plugin command'));
    put(path.join(live, 'commands', 'sub', 'deep.md'), skillText('Nested'));
    put(path.join(unlisted, 'skills', 'o', 'SKILL.md'), skillText('Disabled'));

    expect((await publishedCatalog(config)).skills).toEqual([
      { name: 'p:s', description: 'Plugin skill' },
      { name: 'p:c', description: 'Plugin command' },
    ]);

    put(path.join(live, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'q' }));
    expect((await publishedCatalog(config)).skills.map((skill) => skill.name)).toEqual([
      'q:s',
      'q:c',
    ]);
  });

  it('[cli-149] a directory lists its own plugins, commands and skills with the install path recorded for it, minus the names of the general list', async () => {
    const config = tempDir('board-claude-');
    const directory = tempDir('board-project-');
    const user = tempDir('plugin-user-');
    const local = tempDir('plugin-local-');
    put(path.join(config, 'settings.json'), JSON.stringify({ enabledPlugins: { 'p1@m': true } }));
    put(
      path.join(directory, '.claude', 'settings.local.json'),
      JSON.stringify({ enabledPlugins: { 'p2@m': true } }),
    );
    installPlugin(config, {
      'p1@m': [{ scope: 'user', installPath: user }],
      'p2@m': [
        { scope: 'user', installPath: user },
        { scope: 'local', projectPath: '/elsewhere', installPath: user },
        { scope: 'local', projectPath: directory, installPath: local },
      ],
    });
    put(path.join(user, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'p1' }));
    put(path.join(user, 'skills', 'shared', 'SKILL.md'), skillText('Shared'));
    put(path.join(local, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'p2' }));
    put(path.join(local, 'skills', 'mine', 'SKILL.md'), skillText('Project plugin skill'));
    put(path.join(config, 'commands', 'dup.md'), skillText('From the config folder'));
    put(path.join(directory, '.claude', 'commands', 'dup.md'), skillText('Same name'));
    put(path.join(directory, '.claude', 'commands', 'y.md'), skillText('Project command'));
    put(path.join(directory, '.claude', 'skills', 'own', 'SKILL.md'), skillText('Own'));

    const empty = tempDir('board-empty-');
    const document = await publishedCatalog(config, [directory, empty]);

    expect(document.skills.map((skill) => skill.name)).toEqual(['dup', 'p1:shared']);
    expect(document.dirs).toEqual({
      [directory]: [
        { name: 'own', description: 'Own' },
        { name: 'y', description: 'Project command' },
        { name: 'p2:mine', description: 'Project plugin skill' },
      ],
    });
  });

  it('[cli-150] the catalog lists the config folder commands and synced skills, and keeps going past an unreadable settings or plugin file', async () => {
    const config = tempDir('board-claude-');
    const install = tempDir('plugin-broken-');
    put(path.join(config, 'commands', 'x.md'), skillText('Legacy command'));
    put(path.join(config, 'commands', 'notes.txt'), 'not a command');
    put(path.join(config, 'skills', 'synced', 'some-id', 'z', 'SKILL.md'), skillText('Synced'));
    put(path.join(config, 'skills', 'synced', 'some-id', 'manifest.json'), '{}');
    put(path.join(config, 'skills', 'plain', 'SKILL.md'), skillText('Plain'));
    put(path.join(config, 'settings.json'), '{ not json');
    expect((await publishedCatalog(config)).skills).toEqual([
      { name: 'plain', description: 'Plain' },
      { name: 'z', description: 'Synced' },
      { name: 'x', description: 'Legacy command' },
    ]);

    put(path.join(config, 'settings.json'), JSON.stringify({ enabledPlugins: { 'b@m': true } }));
    put(path.join(config, 'plugins', 'installed_plugins.json'), '[[');
    expect((await publishedCatalog(config)).skills).toHaveLength(3);

    installPlugin(config, { 'b@m': [{ scope: 'user', installPath: install }] });
    put(path.join(install, '.claude-plugin', 'plugin.json'), 'nope');
    put(path.join(install, 'skills', 's', 'SKILL.md'), skillText('Falls back to the key'));
    expect((await publishedCatalog(config)).skills.map((skill) => skill.name)).toContain('b:s');
  });

  it('[cli-151] the catalog cuts a description to 200 characters on one line and drops every description when over its sealed cap', async () => {
    const config = tempDir('board-claude-');
    put(path.join(config, 'skills', 'long', 'SKILL.md'), skillText(`"${'word '.repeat(80)}"`));
    const [cut] = (await publishedCatalog(config)).skills;
    expect(cut?.description).toHaveLength(200);
    expect(cut?.description?.endsWith('…')).toBe(true);

    for (let index = 0; index < 1_500; index += 1) {
      put(
        path.join(config, 'skills', `s${index}`, 'SKILL.md'),
        skillText(`"${'x'.repeat(190)} ${index}"`),
      );
    }
    const { skills } = await publishedCatalog(config);
    expect(skills).toHaveLength(1_501);
    expect(skills.every((skill) => skill.description === null)).toBe(true);
  });

  it('[cli-086] a tick publishes the lanes, name and default only, and resends only when they change', async () => {
    const rigged = await rig({
      env: PROCESS,
      config:
        'machine: test-machine\nlanes:\n  deep:\n    slots: 2\n    cwd: /srv/deep\n  quick:\n    slots: 1\n    default: true\n',
    });
    const { stub, cli } = rigged;
    const lanesOf = async (index: number) =>
      (
        JSON.parse(
          await stub.open(
            bindings.machineDocument('machine.catalog', 'test-machine'),
            stub.bodies('set-catalog')[index]?.catalog as string,
          ),
        ) as { lanes: unknown }
      ).lanes;
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(await lanesOf(0)).toEqual([
      { name: 'deep', default: false },
      { name: 'quick', default: true },
    ]);
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('set-catalog')).toHaveLength(1);

    writeFileSync(
      path.join(contextOf(rigged).dirs.config, 'config.yaml'),
      'machine: test-machine\nlanes:\n  deep:\n    slots: 2\n    default: true\n  quick:\n    slots: 1\n',
    );
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('set-catalog')).toHaveLength(2);
    expect(await lanesOf(1)).toEqual([
      { name: 'deep', default: true },
      { name: 'quick', default: false },
    ]);
  });

  it('[cli-086] without lanes in the config the catalog lists the general lane as default', async () => {
    const { stub, cli } = await rig({ env: PROCESS });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    const document = JSON.parse(
      await stub.open(
        bindings.machineDocument('machine.catalog', 'test-machine'),
        stub.bodies('set-catalog')[0]?.catalog as string,
      ),
    ) as { lanes: unknown };
    expect(document.lanes).toEqual([{ name: 'general', default: true }]);
  });

  it('[cli-069] a worker starts as a transient systemd unit on Linux and as a detached process otherwise', async () => {
    const bin = mkdtempSync(path.join(os.tmpdir(), 'board-systemd-'));
    chmodSync(
      (() => {
        const file = path.join(bin, 'systemd-run');
        writeFileSync(file, '#!/bin/sh\n');
        return file;
      })(),
      0o755,
    );
    const calls: { file: string; args: readonly string[] }[] = [];
    const unit = await rig({
      platform: 'linux',
      env: {
        PATH: bin,
        SOME_SECRET: 'not-passed',
        RUMO_MARKER: 'passed',
        RUMO_OTHER_SECRET: 'abm_secrettoken',
      },
      exec: (file, args) => {
        calls.push({ file, args });
        return { code: 0, stdout: '' };
      },
    });
    await unit.stub.addTask({ id: 'taskAAAA', status: 'todo' });
    expect(await unit.cli.run('internal', 'dispatch')).toBe(0);
    expect(unit.cli.test.detachedCalls).toHaveLength(0);
    const call = calls.find((entry) => entry.file === 'systemd-run');
    expect(call?.args).toEqual(
      expect.arrayContaining(['--user', '--collect', '--unit=rumo-default-task-taskAAAA']),
    );
    expect(call?.args.some((arg) => arg.startsWith('--setenv=PATH='))).toBe(true);
    expect(call?.args).toEqual(
      expect.arrayContaining(['--setenv=RUMO_MARKER', '--setenv=RUMO_OTHER_SECRET']),
    );
    expect(call?.args.join(' ')).not.toContain('SOME_SECRET');
    expect(call?.args.join(' ')).not.toContain('abm_secrettoken');
    expect(call?.args.join(' ')).not.toContain('=passed');
    expect(call?.args.slice(-3)).toEqual(['internal', 'worker', 'taskAAAA']);

    const forced = await rig({ platform: 'linux', env: { PATH: bin, ...PROCESS } });
    await forced.stub.addTask({ id: 'taskBBBB', status: 'todo' });
    expect(await forced.cli.run('internal', 'dispatch')).toBe(0);
    expect(forced.cli.test.detachedCalls).toHaveLength(1);
  });

  it('[cli-093] a running task of this machine whose worker is gone goes to needs-me with the reason and where the log is, no log lines', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const { dirs } = contextOf(rigged);
    await stub.addTask({ id: 'runAAAAA', status: 'running', machine: 'test-machine' });
    mkdirSync(path.join(dirs.state, 'logs'), { recursive: true });
    writeFileSync(path.join(dirs.state, 'logs', 'runAAAAA.log'), 'first\nsweepmarker\nlast\n');
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.tasks.get('runAAAAA')?.status).toBe('needs-me');
    const notes = await noteTexts(stub, 'runAAAAA');
    expect(notes[0]).toContain('The worker is no longer running.');
    expect(notes[0]).toContain('The full log is in the Transcript and on test-machine at ');
    expect(notes[0]).not.toContain('sweepmarker');
    expect(stub.notes.get('runAAAAA')?.[0]).toMatchObject({ author: 'system', kind: 'event' });
  });

  it('[cli-066] a running task whose worker lives, or that was only just started, is left alone', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const { dirs } = contextOf(rigged);
    await stub.addTask({ id: 'liveAAAA', status: 'running', machine: 'test-machine' });
    await stub.addTask({ id: 'freshAAA', status: 'running', machine: 'test-machine' });
    await stub.addTask({ id: 'otherAAA', status: 'running', machine: 'someone-else' });
    createRunFiles(dirs.run).writeId('liveAAAA', 'pid', process.pid);
    writeFileSync(
      path.join(dirs.run, 'freshAAA.lane'),
      JSON.stringify({ lane: 'general', borrowed: false, startedAt: new Date().toISOString() }),
    );
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    for (const id of ['liveAAAA', 'freshAAA', 'otherAAA']) {
      expect(stub.tasks.get(id)?.status).toBe('running');
    }
  });

  it('[cli-064] a todo task whose last worker is still stopping waits and the tick is due again soon', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const { dirs } = contextOf(rigged);
    await stub.addTask({ id: 'backAAAA', status: 'todo', machine: 'test-machine' });
    createRunFiles(dirs.run).writeId('backAAAA', 'pid', process.pid);
    writeFileSync(
      path.join(dirs.run, 'backAAAA.lane'),
      JSON.stringify({ lane: 'general', borrowed: false, startedAt: new Date().toISOString() }),
    );
    const before = Date.now();
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.tasks.get('backAAAA')?.status).toBe('todo');
    expect(cli.stdout()).toContain('SKIP backAAAA its last worker is still stopping');
    const due = Date.parse(readFileSync(path.join(dirs.run, 'dispatch.next'), 'utf8'));
    expect(due).toBeGreaterThan(before);
    expect(due).toBeLessThan(before + 60_000);
  });

  it('[cli-100] a todo task kept out by full slots asks for a recheck only once a holder has left Running, and starts when its slot frees', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const { dirs } = contextOf(rigged);
    const held = ['runAAAAA', 'runBBBBB', 'runCCCCC'];
    for (const id of held) {
      await stub.addTask({ id, status: 'running', machine: 'test-machine' });
      createRunFiles(dirs.run).writeId(id, 'pid', process.pid);
      writeFileSync(
        path.join(dirs.run, `${id}.lane`),
        JSON.stringify({
          lane: 'general',
          borrowed: false,
          startedAt: new Date(Date.now() - 60_000).toISOString(),
        }),
      );
    }
    await stub.addTask({ id: 'waitAAAA', status: 'todo' });
    const next = path.join(dirs.run, 'dispatch.next');

    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.tasks.get('waitAAAA')?.status).toBe('todo');
    expect(cli.stdout()).toContain('general=3/3');
    expect(existsSync(next)).toBe(false);

    stub.patch('runCCCCC', { status: 'done' });
    const before = Date.now();
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    const after = Date.now();
    expect(stub.tasks.get('waitAAAA')?.status).toBe('todo');
    const due = Date.parse(readFileSync(next, 'utf8'));
    expect(due).toBeGreaterThan(before);
    expect(due).toBeLessThanOrEqual(after + 5_000);

    createRunFiles(dirs.run).clear('runCCCCC');
    rmSync(path.join(dirs.run, 'runCCCCC.lane'), { force: true });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.tasks.get('waitAAAA')?.status).toBe('running');
  });

  it('[cli-066] a run over the maximum hours is stopped and swept', async () => {
    const rigged = await rig({ env: PROCESS, config: 'machine: test-machine\nmaxRunHours: 1\n' });
    const { stub, cli } = rigged;
    const { dirs } = contextOf(rigged);
    await stub.addTask({ id: 'longAAAA', status: 'running', machine: 'test-machine' });
    stub.patch('longAAAA', { runStartedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() });
    const sleeper = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' });
    const exited = new Promise<void>((resolve) => sleeper.once('exit', () => resolve()));
    try {
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      createRunFiles(dirs.run).writeId('longAAAA', 'pid', sleeper.pid as number);
      expect(await cli.run('internal', 'dispatch')).toBe(0);
      await exited;
    } finally {
      sleeper.kill('SIGKILL');
    }
    expect(stub.tasks.get('longAAAA')?.status).toBe('needs-me');
    expect(cli.stdout()).toContain('over the limit of 1 hours');
  });

  it('[cli-070] PR states are refreshed through gh at most every 10 minutes', async () => {
    const bin = mkdtempSync(path.join(os.tmpdir(), 'board-gh-'));
    const gh = path.join(bin, 'gh');
    writeFileSync(gh, '#!/bin/sh\n');
    chmodSync(gh, 0o755);
    const lookups: string[] = [];
    const rigged = await rig({
      env: { ...PROCESS, PATH: bin },
      exec: (file, args) => {
        if (file === 'gh') lookups.push(args[2] ?? '');
        return { code: 0, stdout: 'MERGED\n' };
      },
    });
    const { stub, cli } = rigged;
    const url = 'https://github.com/acme/widgets/pull/7';
    await stub.addTask({ id: 'prAAAAAA', status: 'backlog' });
    stub.patch('prAAAAAA', {
      prs: [{ id: 'pr1', pr: await stub.seal(bindings.pr('prAAAAAA'), url), state: null }],
    });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(lookups).toEqual([url]);
    expect(stub.tasks.get('prAAAAAA')?.prs[0]?.state).toBe('merged');
    expect(cli.stdout()).toContain('PRSTATE prAAAAAA merged');
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(lookups).toHaveLength(1);
  });

  it('[cli-070] the tick lists tasks without prompts and reads them only when a PR refresh is due', async () => {
    const bin = mkdtempSync(path.join(os.tmpdir(), 'board-gh-'));
    const gh = path.join(bin, 'gh');
    writeFileSync(gh, '#!/bin/sh\n');
    chmodSync(gh, 0o755);
    const lookups: string[] = [];
    const { stub, cli } = await rig({
      env: { ...PROCESS, PATH: bin },
      exec: (file, args) => {
        if (file === 'gh') lookups.push(args[2] ?? '');
        return { code: 0, stdout: 'MERGED\n' };
      },
    });
    const url = 'https://github.com/acme/widgets/pull/9';
    await stub.addTask({ id: 'prBBBBBB', status: 'backlog', input: `Review ${url}` });

    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(lookups).toEqual([url]);
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    const lists = stub.bodies('list-tasks');
    expect(lists.filter((body) => body.withoutInput !== true)).toHaveLength(1);
    expect(lists.filter((body) => body.withoutInput === true)).toHaveLength(2);
  });

  it('[cli-070] without gh nothing is looked up and nothing is logged', async () => {
    const { stub, cli } = await rig({ env: { ...PROCESS, PATH: '/nonexistent' } });
    await stub.addTask({ id: 'prAAAAAA', status: 'backlog' });
    stub.patch('prAAAAAA', {
      prs: [
        {
          id: 'pr1',
          pr: await stub.seal(bindings.pr('prAAAAAA'), 'https://github.com/acme/widgets/pull/7'),
          state: null,
        },
      ],
    });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(cli.stdout()).not.toContain('PRSTATE');
    expect(stub.bodies('set-pr-states')).toHaveLength(0);
  });

  it('[cli-064] applies the pause, resume and run requests of the board to the feeds and acknowledges them', async () => {
    const rigged = await rig({
      env: PROCESS,
      config:
        'machine: test-machine\nfeeds:\n  nightly:\n    integration: mk:items\n    action: list\n    every: 10m\n    dir: /tmp\n',
    });
    const { stub, cli } = rigged;
    stub.setFeedRequests([`pause:${feedIdOf('nightly')}`, `run:${feedIdOf('nightly')}`]);
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    const state = readFeedState(contextOf(rigged).dirs, 'nightly');
    expect(state.paused).toBe(true);
    expect(state.runRequestedAt).toBeDefined();
    expect(stub.bodies('ack-feed-requests')).toHaveLength(1);
  });
});

describe('what a finished run left for the tick', () => {
  const RUN = 'runAAAAAAAAAAAAAA';
  const LOST = 'The worker is no longer running.';

  async function leftBehind(
    rigged: Rig,
    id: string,
    { end = true, at = new Date().toISOString() } = {},
  ) {
    const { stub } = rigged;
    const ctx = contextOf(rigged);
    await stub.addTask({ id, status: 'running', machine: 'test-machine' });
    stub.patch(id, { run: RUN });
    const { keys } = await openSession({ rt: ctx.rt, dirs: ctx.dirs, dryRun: false });
    const outbox = createOutbox(ctx.dirs.state);
    outbox.add(id, {
      kind: 'note',
      at,
      noteId: `reply-${id}`,
      author: 'agent',
      ...(await sealedNote(keys, id, 'agent', 'comment', 'the reply')),
    });
    if (end) {
      const notDone = await sealedNote(keys, id, 'system', 'comment', NOT_MARKED_DONE);
      outbox.add(id, {
        kind: 'end',
        at,
        run: RUN,
        how: 'finish',
        notDone: { ...notDone, noteId: `not-done-${id}` },
      });
    }
    return outbox;
  }

  it('[cli-147] delivers the reply and the end before the sweep looks at the task', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const outbox = await leftBehind(rigged, 'keptAAAA');
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.tasks.get('keptAAAA')?.status).toBe('needs-me');
    expect(await noteTexts(stub, 'keptAAAA')).toEqual(['the reply', NOT_MARKED_DONE]);
    expect(cli.stdout()).toContain('DELIVERED keptAAAA 2');
    expect(cli.stdout()).not.toContain('KEPT-END');
    expect(outbox.tasks()).toEqual([]);
  });

  it.each([
    { answer: 'no answer', fail: 'loseAnswerOnce', tried: 1 },
    { answer: 'a 500', fail: 'failOnce', tried: 3 },
  ] as const)(
    '[cli-147] leaves a task with a kept end running after $answer and delivers it next tick',
    async ({ fail, tried }) => {
      const rigged = await rig({ env: PROCESS });
      const { stub, cli } = rigged;
      await leftBehind(rigged, 'keptAAAA');
      await leftBehind(rigged, 'keptBBBB');
      stub[fail]('add-note');
      expect(await cli.run('internal', 'dispatch')).toBe(0);
      expect(stub.tasks.get('keptAAAA')?.status).toBe('running');
      expect(stub.bodies('add-note')).toHaveLength(tried);
      expect(cli.stdout()).toContain('KEPT-END keptAAAA waits for the server');
      expect(await cli.run('internal', 'dispatch')).toBe(0);
      for (const id of ['keptAAAA', 'keptBBBB']) {
        expect(stub.tasks.get(id)?.status).toBe('needs-me');
        expect(await noteTexts(stub, id)).toEqual(['the reply', NOT_MARKED_DONE]);
      }
    },
  );

  it('[cli-147] delivers a kept reply with no end and still fails the task whose worker is gone', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    await leftBehind(rigged, 'keptAAAA', { end: false });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.tasks.get('keptAAAA')?.status).toBe('needs-me');
    const notes = await noteTexts(stub, 'keptAAAA');
    expect(notes).toHaveLength(2);
    expect(notes[0]).toBe('the reply');
    expect(notes[1]).toContain(LOST);
  });

  it('[cli-147] leaves what a live worker kept to that worker', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const outbox = await leftBehind(rigged, 'keptAAAA');
    createRunFiles(contextOf(rigged).dirs.run).writeId('keptAAAA', 'pid', process.pid);
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.commands()).not.toContain('add-note');
    expect(outbox.list('keptAAAA')).toHaveLength(2);
  });

  it('[cli-147] sends and drops nothing on --dry-run', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const old = new Date(Date.now() - 15 * 86_400_000).toISOString();
    const outbox = await leftBehind(rigged, 'keptAAAA', { at: old });
    expect(await cli.run('internal', 'dispatch', '--dry-run')).toBe(0);
    expect(cli.stdout()).toContain('DRY deliver keptAAAA 2');
    expect(stub.commands()).not.toContain('add-note');
    expect(outbox.list('keptAAAA')).toHaveLength(2);
  });

  it('[cli-147] drops what was kept for more than 14 days and then sweeps the task', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const old = new Date(Date.now() - 15 * 86_400_000);
    await leftBehind(rigged, 'keptAAAA', { at: old.toISOString() });
    const folder = path.join(contextOf(rigged).dirs.state, 'outbox', 'keptAAAA');
    for (const name of ['000003.json', '000004.json.tmp-1-ab']) {
      writeFileSync(path.join(folder, name), 'torn');
      utimesSync(path.join(folder, name), old, old);
    }
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(cli.stdout()).toContain('DROP-KEPT keptAAAA');
    expect(existsSync(folder)).toBe(false);
    const notes = await noteTexts(stub, 'keptAAAA');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(LOST);
  });

  it('[cli-147] warns about a folder it cannot read and goes on to the next task', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    await leftBehind(rigged, 'keptBBBB');
    await stub.addTask({ id: 'keptAAAA', status: 'running', machine: 'test-machine' });
    writeFileSync(path.join(contextOf(rigged).dirs.state, 'outbox', 'keptAAAA'), '');
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(cli.stdout()).toMatch(/WARN .*keptAAAA/);
    expect((await noteTexts(stub, 'keptAAAA'))[0]).toContain(LOST);
    expect(await noteTexts(stub, 'keptBBBB')).toEqual(['the reply', NOT_MARKED_DONE]);
  });

  it('[cli-147] fails a task whose only kept end is of an earlier run', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    await leftBehind(rigged, 'keptAAAA');
    stub.patch('keptAAAA', { run: 'runBBBBBBBBBBBBBB' });
    stub.failOnce('add-note');
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.tasks.get('keptAAAA')?.status).toBe('needs-me');
    expect((await noteTexts(stub, 'keptAAAA')).join()).toContain(LOST);
  });
});

describe('waits and watches in a tick', () => {
  it('[cli-064] wakes a waiting task whose time is up, and one with an event nobody received', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const { dirs } = contextOf(rigged);
    await stub.addTask({ id: 'dueAAAAA', status: 'waiting', machine: 'test-machine' });
    stub.patch('dueAAAAA', { wakeAt: new Date(Date.now() - 1_000).toISOString() });
    await stub.addTask({ id: 'eventAAA', status: 'waiting', machine: 'test-machine' });
    stub.patch('eventAAA', { wakeAt: future(60) });
    await stub.addTask({ id: 'sleepAAA', status: 'waiting', machine: 'test-machine' });
    stub.patch('sleepAAA', { wakeAt: future(60) });
    new WatchStore(dirs.state).writeEvent({
      id: 'e1',
      task: 'eventAAA',
      name: 'ci',
      at: new Date().toISOString(),
      kind: 'event',
      text: 'CI passed',
    });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect((await noteTexts(stub, 'dueAAAAA'))[0]).toContain('its time ran out');
    expect((await noteTexts(stub, 'eventAAA'))[0]).toContain('CI passed');
    expect(new WatchStore(dirs.state).events('eventAAA')).toHaveLength(0);
    expect(stub.tasks.get('sleepAAA')?.status).toBe('waiting');
  });

  async function twoEvents() {
    const rigged = await rig({ env: PROCESS });
    const { stub } = rigged;
    const store = new WatchStore(contextOf(rigged).dirs.state);
    await stub.addTask({ id: 'eventAAA', status: 'waiting', machine: 'test-machine' });
    stub.patch('eventAAA', { wakeAt: future(60) });
    store.writeEvent(eventOf('eventAAA'));
    store.writeEvent({ ...eventOf('eventAAA'), id: 'e2', name: 'lint', text: 'lint passed' });
    return { ...rigged, store };
  }

  it('[cli-133] two events of a waiting task are one wake and one comment, each a note of its own', async () => {
    const { stub, cli, store } = await twoEvents();
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('wake').map((body) => body.noteId)).toEqual(['e1']);
    expect(stub.bodies('add-note').map((body) => body.noteId)).toContain('e2');
    expect(stub.notes.get('eventAAA')?.map((note) => note.id)).toEqual(
      expect.arrayContaining(['e1', 'e2']),
    );
    const written = await noteTexts(stub, 'eventAAA');
    expect(written.filter((text) => text.includes('CI passed'))).toHaveLength(1);
    expect(written.filter((text) => text.includes('lint passed'))).toHaveLength(1);
    expect(store.events('eventAAA')).toHaveLength(0);
  });

  it('[cli-133] two events whose wake answer is lost end as one note each after a scan', async () => {
    const rigged = await twoEvents();
    const { stub, cli, store } = rigged;
    stub.loseAnswerOnce('wake');
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    const ctx = contextOf(rigged);
    await scanWatches(
      {
        s: await openSession({ rt: ctx.rt, dirs: ctx.dirs, dryRun: false }),
        store,
        dryRun: false,
        now: () => new Date(),
        log: () => undefined,
        exec: () => Promise.resolve({ code: 1, stdout: '' }),
        isAlive: () => false,
      },
      { timeLeftMs: 5_000 },
    );
    const written = await noteTexts(stub, 'eventAAA');
    expect(written.filter((text) => text.includes('CI passed'))).toHaveLength(1);
    expect(written.filter((text) => text.includes('lint passed'))).toHaveLength(1);
    expect(store.events('eventAAA')).toHaveLength(0);
  });

  it('[cli-133] a later event that fails stays for the next scan, and the watches are published', async () => {
    const rigged = await twoEvents();
    const { stub, cli, store } = rigged;
    store.write(watchOf('eventAAA', 'build', 'aaaaaaaaaaaaaaaa'));
    touchHeartbeat(contextOf(rigged).dirs.state, new Date());
    stub.failOnce('add-note');
    await cli.run('internal', 'dispatch');
    expect(store.events('eventAAA').map((event) => event.id)).toEqual(['e2']);
    expect(stub.bodies('set-watches')).toHaveLength(1);
    expect(
      JSON.parse(await stub.open(bindings.watches('eventAAA'), stub.watches.get('eventAAA') ?? '')),
    ).toMatchObject({ watches: [{ name: 'build' }], pendingEvents: 1 });
    expect(await noteTexts(stub, 'eventAAA')).toEqual([expect.stringContaining('CI passed')]);
    const ctx = contextOf(rigged);
    await scanWatches(
      {
        s: await openSession({ rt: ctx.rt, dirs: ctx.dirs, dryRun: false }),
        store,
        dryRun: false,
        now: () => new Date(),
        log: () => undefined,
        exec: () => Promise.resolve({ code: 1, stdout: '' }),
        isAlive: () => false,
      },
      { timeLeftMs: 5_000 },
    );
    const written = await noteTexts(stub, 'eventAAA');
    expect(written.filter((text) => text.includes('lint passed'))).toHaveLength(1);
    expect(store.events('eventAAA')).toHaveLength(0);
  });

  it('[cli-064] drops the watches of a finished task and applies the stops of the user', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const { dirs } = contextOf(rigged);
    const store = new WatchStore(dirs.state);
    await stub.addTask({ id: 'doneAAAA', status: 'done' });
    await stub.addTask({ id: 'stopAAAA', status: 'waiting', machine: 'test-machine' });
    stub.patch('stopAAAA', { wakeAt: future(60), watchStops: ['0123456789abcdef'] });
    store.write(watchOf('doneAAAA', 'build', 'aaaaaaaaaaaaaaaa'));
    store.write(watchOf('stopAAAA', 'build', '0123456789abcdef'));
    store.write(watchOf('stopAAAA', 'other', 'bbbbbbbbbbbbbbbb'));
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(store.list('doneAAAA').defs).toHaveLength(0);
    expect(store.list('stopAAAA').defs.map((entry) => entry.name)).toEqual(['other']);
    expect(stub.bodies('ack-watch-stops')).toHaveLength(1);
  });

  it('[cli-123] sends nothing for the empty folders an earlier version left, and removes them', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const store = new WatchStore(contextOf(rigged).dirs.state);
    await stub.addTask({ id: 'doneAAAA', status: 'done' });
    await stub.addTask({ id: 'shutAAAA', status: 'done', closed: true });
    const folders = ['doneAAAA', 'shutAAAA', 'goneAAAA'].flatMap((id) => [
      path.join(store.watchesDir, id),
      path.join(store.eventsDir, id),
    ]);
    for (const folder of folders) mkdirSync(folder, { recursive: true });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('set-watches')).toHaveLength(0);
    expect(stub.bodies('get-task')).toHaveLength(0);
    expect(cli.stdout()).not.toContain('DROP-WATCHES');
    expect(folders.filter((folder) => existsSync(folder))).toEqual([]);
  });

  it('[cli-123] drops a finished task once, and not on a dry run, without telling a board that holds no watches', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const store = new WatchStore(contextOf(rigged).dirs.state);
    await stub.addTask({ id: 'doneAAAA', status: 'done', machine: 'test-machine' });
    store.write(watchOf('doneAAAA', 'build', 'aaaaaaaaaaaaaaaa'));
    store.writeEvent(eventOf('doneAAAA'));
    writeFileSync(path.join(store.watchesDir, 'doneAAAA', 'broken.json'), '{');
    const folders = [
      path.join(store.watchesDir, 'doneAAAA'),
      path.join(store.eventsDir, 'doneAAAA'),
    ];
    const drops = () => cli.stdout().split('DROP-WATCHES doneAAAA').length - 1;

    expect(await cli.run('internal', 'dispatch', '--dry-run')).toBe(0);
    expect(drops()).toBe(1);
    expect(folders.filter((folder) => existsSync(folder))).toEqual(folders);
    expect(store.list('doneAAAA').defs).toHaveLength(1);

    cli.reset();
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(drops()).toBe(1);
    expect(folders.filter((folder) => existsSync(folder))).toEqual([]);

    cli.reset();
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(drops()).toBe(0);
    expect(stub.bodies('set-watches')).toHaveLength(0);
  });

  it('[cli-123] tells a board that still holds watches once, and tries again after a failure', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const store = new WatchStore(contextOf(rigged).dirs.state);
    await stub.addTask({ id: 'doneAAAA', status: 'done', machine: 'test-machine' });
    stub.patch('doneAAAA', { watches: await stub.seal(bindings.watches('doneAAAA'), '{}') });
    store.write(watchOf('doneAAAA', 'build', 'aaaaaaaaaaaaaaaa'));
    const folder = path.join(store.watchesDir, 'doneAAAA');
    stub.failOnce('set-watches');

    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(cli.stdout()).toContain('WARN clearing the watches of doneAAAA failed');
    expect(existsSync(folder)).toBe(true);

    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.tasks.get('doneAAAA')?.watches).toBeNull();
    expect(existsSync(folder)).toBe(false);

    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('set-watches')).toHaveLength(2);
  });

  it('[cli-123] clears once a board that holds watches for a finished task with nothing stored here', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    await stub.addTask({ id: 'doneAAAA', status: 'done', machine: 'test-machine' });
    stub.patch('doneAAAA', { watches: await stub.seal(bindings.watches('doneAAAA'), '{}') });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('set-watches')).toHaveLength(1);
    expect(stub.tasks.get('doneAAAA')?.watches).toBeNull();
  });

  it('[cli-123] leaves the board of a task of another machine alone and removes its folder', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const store = new WatchStore(contextOf(rigged).dirs.state);
    await stub.addTask({ id: 'doneAAAA', status: 'done', machine: 'other-machine' });
    stub.patch('doneAAAA', { watches: await stub.seal(bindings.watches('doneAAAA'), '{}') });
    store.write(watchOf('doneAAAA', 'build', 'aaaaaaaaaaaaaaaa'));
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.bodies('set-watches')).toHaveLength(0);
    expect(existsSync(path.join(store.watchesDir, 'doneAAAA'))).toBe(false);
  });

  it('[cli-123] warns about a folder it cannot remove and drops the next task', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const store = new WatchStore(contextOf(rigged).dirs.state);
    await stub.addTask({ id: 'doneAAAA', status: 'done' });
    await stub.addTask({ id: 'doneBBBB', status: 'done' });
    store.write(watchOf('doneAAAA', 'build', 'aaaaaaaaaaaaaaaa'));
    store.write(watchOf('doneBBBB', 'build', 'bbbbbbbbbbbbbbbb'));
    const locked = path.join(store.watchesDir, 'doneAAAA');
    chmodSync(locked, 0o500);
    try {
      expect(await cli.run('internal', 'dispatch')).toBe(0);
    } finally {
      chmodSync(locked, 0o700);
    }
    expect(cli.stdout()).toContain('WARN removing the watches of doneAAAA failed');
    expect(existsSync(path.join(store.watchesDir, 'doneBBBB'))).toBe(false);
  });

  it('[cli-123] keeps the empty folder of an open task', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub, cli } = rigged;
    const store = new WatchStore(contextOf(rigged).dirs.state);
    await stub.addTask({ id: 'openAAAA', status: 'waiting', machine: 'test-machine' });
    stub.patch('openAAAA', { wakeAt: future(60) });
    const folder = path.join(store.eventsDir, 'openAAAA');
    mkdirSync(folder, { recursive: true });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(existsSync(folder)).toBe(true);
  });

  it('[cli-123] takes a folder another process removed meanwhile as empty', () => {
    const store = new WatchStore(tmpDir());
    const folder = path.join(store.watchesDir, 'goneAAAA');
    mkdirSync(folder, { recursive: true });
    expect(() =>
      store.pruneEmpty(() => {
        rmSync(folder, { recursive: true });
        return false;
      }),
    ).not.toThrow();
  });

  it('[cli-123] stops dropping when its time budget is spent, and leaves the rest', async () => {
    const rigged = await rig({ env: PROCESS });
    const store = new WatchStore(contextOf(rigged).dirs.state);
    store.writeEvent(eventOf('goneAAAA'));
    store.writeEvent(eventOf('goneBBBB'));
    const ctx = contextOf(rigged);
    const session = await openSession(ctx);
    const lines: string[] = [];
    let clock = 0;
    const env = {
      ctx,
      s: session,
      now: () => new Date(clock),
      log: (line: string) => {
        lines.push(line);
        if (line.startsWith('DROP-WATCHES')) clock += 1_000;
      },
    } as unknown as TickEnv;
    await dropFinishedWatches(env, store, [], 1_000);
    expect(store.tasks()).toEqual(['goneBBBB']);
    expect(lines).toContain('WARN dropping watches stopped: the time budget of the step is spent');
  });
});

describe('the watch runner', () => {
  async function runner(rigged: Rig) {
    const ctx = contextOf(rigged);
    const s = await openSession({ rt: ctx.rt, dirs: ctx.dirs, dryRun: false });
    const store = new WatchStore(ctx.dirs.state);
    const lines: string[] = [];
    const calls: string[] = [];
    const deps = (code: number, stdout = ''): ScanDeps => ({
      s,
      store,
      dryRun: false,
      now: () => new Date(),
      log: (line) => lines.push(line),
      exec: (file, args) => {
        calls.push(`${file} ${args.join(' ')}`);
        return Promise.resolve({ code, stdout });
      },
      isAlive: () => false,
    });
    return { ctx, s, store, lines, calls, deps };
  }

  const command = (task: string, overrides: Partial<WatchDef> = {}): WatchDef => ({
    id: '0123456789abcdef',
    name: 'check',
    task,
    createdAt: new Date(Date.now() - 120_000).toISOString(),
    deadline: future(30),
    everyMs: 15_000,
    source: { kind: 'command', command: 'make ready', cwd: '/tmp' },
    ...overrides,
  });

  it('[cli-064] a command watch that passes wakes its waiting task with the output, and goes away', async () => {
    const rigged = await rig({ env: PROCESS });
    const { store, deps, calls } = await runner(rigged);
    await rigged.stub.addTask({ id: 'taskAAAA', status: 'waiting', machine: 'test-machine' });
    store.write(command('taskAAAA'));
    await scanWatches(deps(0, 'all ready\n'), { timeLeftMs: 5_000 });
    expect(calls).toEqual(['sh -c make ready']);
    expect(rigged.stub.tasks.get('taskAAAA')?.status).toBe('todo');
    expect((await noteTexts(rigged.stub, 'taskAAAA'))[0]).toContain('all ready');
    expect(store.list('taskAAAA').defs).toHaveLength(0);
    expect(store.events('taskAAAA')).toHaveLength(0);
  });

  it('[cli-131] a wake whose answer is lost is one note with one id when the event goes again', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub } = rigged;
    const { store, deps } = await runner(rigged);
    await stub.addTask({ id: 'taskAAAA', status: 'waiting', machine: 'test-machine' });
    store.write(command('taskAAAA'));
    stub.loseAnswerOnce('wake');
    await scanWatches(deps(0, 'all ready\n'), { timeLeftMs: 5_000 });
    await scanWatches(deps(0, 'all ready\n'), { timeLeftMs: 5_000 });
    const written = await noteTexts(stub, 'taskAAAA');
    expect(written).toHaveLength(1);
    expect(written[0]).toContain('all ready');
    expect(stub.tasks.get('taskAAAA')?.status).toBe('todo');
    expect(store.events('taskAAAA')).toHaveLength(0);
    const [woken] = stub.bodies('wake');
    expect(woken?.noteId).toEqual(expect.any(String));
    expect(stub.bodies('add-note').map((body) => body.noteId)).toEqual([woken?.noteId]);
  });

  it('[cli-131] a comment whose answer is lost is one note when the event goes again', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub } = rigged;
    const { store, deps } = await runner(rigged);
    await stub.addTask({ id: 'needsAAA', status: 'needs-me' });
    store.write(command('needsAAA'));
    stub.loseAnswerOnce('add-note');
    await scanWatches(deps(0, 'all ready\n'), { timeLeftMs: 5_000 });
    await scanWatches(deps(0, 'all ready\n'), { timeLeftMs: 5_000 });
    expect(await noteTexts(stub, 'needsAAA')).toHaveLength(1);
    expect(store.events('needsAAA')).toHaveLength(0);
  });

  it('[cli-131] a wake the server did not apply is applied once when the event goes again', async () => {
    const rigged = await rig({ env: PROCESS });
    const { stub } = rigged;
    const { store, deps } = await runner(rigged);
    await stub.addTask({ id: 'taskAAAA', status: 'waiting', machine: 'test-machine' });
    store.write(command('taskAAAA'));
    stub.failOnce('wake');
    await scanWatches(deps(0, 'all ready\n'), { timeLeftMs: 5_000 });
    expect(stub.tasks.get('taskAAAA')?.status).toBe('todo');
    expect(await noteTexts(stub, 'taskAAAA')).toHaveLength(1);
    expect(store.events('taskAAAA')).toHaveLength(0);
  });

  it('[cli-132] a server without message-note-id gets the event and no note id', async () => {
    const features = FEATURES.filter((feature) => feature !== 'message-note-id');
    const rigged = await rig({ env: PROCESS, board: { features } });
    const { stub } = rigged;
    const { store, deps } = await runner(rigged);
    await stub.addTask({ id: 'taskAAAA', status: 'waiting', machine: 'test-machine' });
    await stub.addTask({ id: 'needsAAA', status: 'needs-me' });
    store.write(command('taskAAAA'));
    store.write(command('needsAAA'));
    await scanWatches(deps(0, 'all ready\n'), { timeLeftMs: 5_000 });
    expect(await noteTexts(stub, 'taskAAAA')).toHaveLength(1);
    expect(await noteTexts(stub, 'needsAAA')).toHaveLength(1);
    const sent = [...stub.bodies('wake'), ...stub.bodies('add-note')];
    expect(sent).toHaveLength(2);
    for (const body of sent) expect(body).not.toHaveProperty('noteId');
  });

  it('[cli-064] a command that fails is kept with its last result, and one that is not due is not run', async () => {
    const rigged = await rig({ env: PROCESS });
    const { store, deps, calls } = await runner(rigged);
    await rigged.stub.addTask({ id: 'taskAAAA', status: 'waiting', machine: 'test-machine' });
    store.write(command('taskAAAA'));
    await scanWatches(deps(1), { timeLeftMs: 5_000 });
    expect(store.read('taskAAAA', 'check')?.last?.summary).toBe('exit 1');
    expect(rigged.stub.tasks.get('taskAAAA')?.status).toBe('waiting');
    await scanWatches(deps(1), { timeLeftMs: 5_000 });
    expect(calls).toHaveLength(1);
  });

  it('[cli-064] a watch past its deadline ends as a timeout, and a timer as an event', async () => {
    const rigged = await rig({ env: PROCESS });
    const { store, deps } = await runner(rigged);
    await rigged.stub.addTask({ id: 'taskAAAA', status: 'waiting', machine: 'test-machine' });
    await rigged.stub.addTask({ id: 'taskBBBB', status: 'waiting', machine: 'test-machine' });
    const past = new Date(Date.now() - 1_000).toISOString();
    store.write(command('taskAAAA', { deadline: past }));
    store.write(
      command('taskBBBB', { name: 'timer', deadline: past, source: { kind: 'timer' }, everyMs: 0 }),
    );
    await scanWatches(deps(0), { timeLeftMs: 5_000 });
    expect((await noteTexts(rigged.stub, 'taskAAAA'))[0]).toContain('timed out');
    expect((await noteTexts(rigged.stub, 'taskBBBB'))[0]).toContain('the timer ended');
  });

  it('[cli-064] an event for a task that is not waiting is left as a note, and a running task keeps it for its worker', async () => {
    const rigged = await rig({ env: PROCESS });
    const { store, deps } = await runner(rigged);
    await rigged.stub.addTask({ id: 'needsAAA', status: 'needs-me' });
    await rigged.stub.addTask({ id: 'runAAAAA', status: 'running', machine: 'test-machine' });
    store.write(command('needsAAA'));
    store.write(command('runAAAAA'));
    await scanWatches(deps(0, 'ready'), { timeLeftMs: 5_000 });
    expect((await noteTexts(rigged.stub, 'needsAAA'))[0]).toContain('ready');
    expect(store.events('needsAAA')).toHaveLength(0);
    expect(rigged.stub.notes.get('runAAAAA') ?? []).toHaveLength(0);
    expect(store.events('runAAAAA')).toHaveLength(1);
  });

  it('[cli-064] a stream watch reports its lines, stops past the budget and reports the end of its command', async () => {
    const rigged = await rig({ env: PROCESS });
    const { store, deps, ctx } = await runner(rigged);
    await rigged.stub.addTask({ id: 'taskAAAA', status: 'needs-me' });
    store.write(
      command('taskAAAA', {
        name: 'tail',
        everyMs: 0,
        source: { kind: 'stream', command: 'tail -f log', cwd: '/tmp', starts: 0, events: 0 },
      }),
    );
    let ended: { code: number | null } | null = null;
    let pending = 'first line\n';
    const killed: string[] = [];
    const stop = new AbortController();
    const unit = runWatchUnit(
      {
        ...deps(0),
        stateDir: ctx.dirs.state,
        startStream: () => ({
          drain: () => {
            const text = pending;
            pending = '';
            return text;
          },
          get ended() {
            return ended;
          },
          kill: () => killed.push('killed'),
        }),
      },
      stop.signal,
      { scanMs: 20 },
    );
    await until(
      async () =>
        (await noteTexts(rigged.stub, 'taskAAAA')).some((text) => text.includes('first line')),
      'the first stream event',
    );
    expect(store.read('taskAAAA', 'tail')?.source).toMatchObject({ kind: 'stream', starts: 1 });
    ended = { code: 3 };
    await until(
      async () =>
        (await noteTexts(rigged.stub, 'taskAAAA')).some((text) => text.includes('exit code 3')),
      'the end of the command',
    );
    stop.abort();
    await unit;
    expect(store.list('taskAAAA').defs).toHaveLength(0);
  });
});

describe('the listener', () => {
  function listener(rigged: Rig, ticks: { count: number }, extra = {}) {
    const stop = new AbortController();
    const done = runListener(
      contextOf(rigged),
      {
        runTick: () => {
          ticks.count += 1;
          return Promise.resolve(0);
        },
        debounceMs: 40,
        backoffBaseMs: 20,
        retryMs: 30,
        feedScanMs: 60_000,
        ...extra,
      },
      stop.signal,
    );
    done.catch(() => undefined);
    return { stop, done };
  }

  it('[cli-065] ticks when it connects and once for the events of a debounce window', async () => {
    const rigged = await rig({ env: PROCESS });
    const ticks = { count: 0 };
    const { stop, done } = listener(rigged, ticks);
    await until(() => rigged.stub.streamCount() === 1 && ticks.count === 1, 'the first tick');
    rigged.stub.emitTasks();
    rigged.stub.emitTasks();
    rigged.stub.emitTasks();
    await until(() => ticks.count === 2, 'the debounced tick');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(ticks.count).toBe(2);
    stop.abort();
    await done;
    expect(rigged.cli.stdout()).toContain('stopped');
  });

  it('[cli-193] probes Codex once when it starts, never Claude, and goes on when the probe fails', async () => {
    const probed: string[] = [];
    const rigged = await rig({
      env: PROCESS,
      exec: (file, args) => {
        probed.push(`${file} ${args.join(' ')}`);
        return Promise.resolve({ code: 0, stdout: 'codex-cli 0.180.0' });
      },
    });
    const { stop, done } = listener(rigged, { count: 0 });
    await until(() => rigged.stub.streamCount() === 1, 'the stream');
    expect(probed.filter((line) => line.startsWith('codex'))).toEqual(['codex --version']);
    expect(probed.some((line) => line.startsWith('claude'))).toBe(false);
    expect(readProbes(contextOf(rigged).dirs.state)).toEqual([
      { id: 'codex', version: '0.180.0', supported: true },
    ]);
    stop.abort();
    await done;
    const failing = await rig({
      env: PROCESS,
      exec: () => Promise.reject(new Error('spawn codex ENOENT')),
    });
    const second = listener(failing, { count: 0 });
    await until(() => failing.stub.streamCount() === 1, 'the stream of the machine without Codex');
    expect(readProbes(contextOf(failing).dirs.state)).toEqual([
      { id: 'codex', version: null, supported: false, problem: 'it is not installed' },
    ]);
    second.stop.abort();
    await second.done;
  });

  it('[cli-065] reconnects after the stream ends, backing off, and ticks again', async () => {
    const rigged = await rig({ env: PROCESS });
    const ticks = { count: 0 };
    const { stop, done } = listener(rigged, ticks);
    await until(() => rigged.stub.streamCount() === 1, 'the stream');
    rigged.stub.endStreams();
    await until(() => ticks.count === 2 && rigged.stub.streamCount() === 1, 'the reconnect');
    stop.abort();
    await done;
  });

  it('[cli-065] keeps a stream that carries only pings, and opens a silent one again', async () => {
    const rigged = await rig({ env: PROCESS });
    const ticks = { count: 0 };
    const opened = (): number =>
      rigged.stub.commands().filter((command) => command === 'events').length;
    const { stop, done } = listener(rigged, ticks, { idleMs: 300 });
    await until(() => rigged.stub.streamCount() === 1 && ticks.count === 1, 'the first tick');
    const pings = setInterval(() => rigged.stub.pingStreams(), 50);
    try {
      await new Promise((resolve) => setTimeout(resolve, 900));
      expect(opened()).toBe(1);
      expect(ticks.count).toBe(1);
    } finally {
      clearInterval(pings);
    }
    await until(() => opened() === 2 && ticks.count === 2, 'the silent stream to be opened again');
    stop.abort();
    await done;
  });

  it('[cli-065] exits 1 once the server no longer serves its token', async () => {
    const rigged = await rig({ env: PROCESS });
    const { done } = listener(rigged, { count: 0 });
    await until(() => rigged.stub.streamCount() === 1, 'the stream');
    rigged.stub.refuseToken();
    await expect(done).rejects.toMatchObject({ exitCode: 1 });
  });

  it('[cli-065] runs a tick again at the time the last tick said something is due', async () => {
    const rigged = await rig({ env: PROCESS });
    const ticks = { count: 0 };
    const { dirs } = contextOf(rigged);
    mkdirSync(dirs.run, { recursive: true });
    const { stop, done } = listener(rigged, ticks, {
      dueFloorMs: 10,
      runTick: () => {
        ticks.count += 1;
        if (ticks.count === 1) {
          writeFileSync(
            path.join(dirs.run, 'dispatch.next'),
            new Date(Date.now() + 60).toISOString(),
          );
        }
        return Promise.resolve(0);
      },
    });
    await until(() => ticks.count === 2, 'the timed tick');
    stop.abort();
    await done;
  });

  it('[cli-085] sends the directory list and applies the rumo agents when it starts', async () => {
    const rigged = await rig({
      env: PROCESS,
      config:
        'machine: test-machine\ndirs:\n  - id: 11111111-1111-4111-8111-111111111111\n    path: /tmp/work\n',
    });
    rigged.stub.setBoardAgents(
      1,
      await rigged.stub.seal(bindings.sharedAgents(1), JSON.stringify({ agents: {} })),
    );
    const { stop, done } = listener(rigged, { count: 0 });
    await until(() => rigged.stub.streamCount() === 1, 'the stream');
    expect(rigged.stub.commands()).toEqual(expect.arrayContaining(['set-dirs', 'get-agents']));
    stop.abort();
    await done;
  });
});

describe('the worker seam', () => {
  const FAKE_CLAUDE = `
const fs = require('node:fs');
const readline = require('node:readline');
const log = process.env.FAKE_LOG;
const note = (entry) => fs.appendFileSync(log, JSON.stringify(entry) + '\\n');
const rl = readline.createInterface({ input: process.stdin });
const task = process.env.RUMO_TASK;
let first = true;
rl.on('line', (line) => {
  const text = JSON.parse(line).message.content[0].text;
  if (first) {
    first = false;
    note({
      kind: 'prompt', text, task, cwd: process.cwd(), start: process.env.RUMO_START_DIR,
      bgWait: process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS,
      pid: fs.readFileSync(process.env.FAKE_RUN + '/' + task + '.pid', 'utf8'),
      pgid: fs.readFileSync(process.env.FAKE_RUN + '/' + task + '.pgid', 'utf8'),
      argv: process.argv.slice(2), self: process.pid,
    });
    console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: '11111111-1111-4111-8111-111111111111' }));
    if (text.includes('#fail')) process.exit(3);
    if (text.includes('#hold')) return;
    if (text.includes('#move-done')) {
      note({ kind: 'moving' });
      console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'sweepmarker' }] } }));
      const go = process.env.FAKE_RUN + '/' + task + '.go';
      const timer = setInterval(() => {
        if (!fs.existsSync(go)) return;
        clearInterval(timer);
        console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'moved' }));
      }, 10);
      return;
    }
    if (text.includes('#auth')) {
      console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'sweepmarker' }] } }));
      console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Failed to authenticate: OAuth session expired and could not be refreshed' }));
      return;
    }
    console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'sweepmarker' }] } }));
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'done' }));
    return;
  }
  note({ kind: 'later', text });
  if (text.includes('shutting down')) process.exit(0);
});
rl.on('close', () => process.exit(0));
`;

  async function worker(prompt: string, config = '') {
    const home = tmpDir();
    const log = path.join(home, 'claude.log');
    const script = path.join(home, 'claude.cjs');
    writeFileSync(script, FAKE_CLAUDE);
    const rigged = await rig({
      env: { ...PROCESS, FAKE_LOG: log },
      config: `machine: test-machine\ndirs:\n  - id: ${DIR}\n    path: ${home}\n${config}`,
    });
    const ctx = contextOf(rigged);
    const rt = {
      ...rigged.cli.test.rt,
      env: { ...rigged.cli.test.rt.env, FAKE_RUN: ctx.dirs.run },
    };
    const context = { ...ctx, rt };
    await rigged.stub.addTask({
      id: 'taskAAAA',
      status: 'running',
      machine: 'test-machine',
      directoryId: DIR,
      input: prompt,
    });
    rigged.stub.patch('taskAAAA', { autoDone: true });
    const startClaude = (
      args: readonly string[],
      options: { cwd: string; env: Record<string, string | undefined> },
    ) =>
      spawn(process.execPath, [script, ...args], {
        cwd: options.cwd,
        env: options.env,
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    const entries = (): Record<string, unknown>[] =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line) as Record<string, unknown>)
        : [];
    return { rigged, context, home, startClaude, entries };
  }

  it('[cli-071] runs claude with the prompt on stdin as stream-json, writes its pid and group, and finishes the task', async () => {
    const { rigged, context, home, startClaude, entries } = await worker(
      'write the report #move-done',
    );
    const finished = runWorker(context, 'taskAAAA', { startClaude });
    await until(
      () => entries().some((entry) => entry.kind === 'moving'),
      'the agent to reach its move',
    );
    rigged.stub.patch('taskAAAA', { status: 'done' });
    writeFileSync(path.join(context.dirs.run, 'taskAAAA.go'), '');
    expect(await finished).toBe(0);
    const [prompt] = entries();
    expect(prompt).toMatchObject({
      kind: 'prompt',
      text: 'write the report #move-done',
      task: 'taskAAAA',
    });
    expect(prompt?.argv).toEqual(
      expect.arrayContaining([
        '-p',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
      ]),
    );
    expect(JSON.stringify(prompt?.argv)).not.toContain('write the report');
    expect(prompt?.pid).toBe(String(process.pid));
    expect(prompt?.pgid).toBe(String(prompt?.self));
    expect(realpath(String(prompt?.cwd))).toBe(realpath(home));
    expect(prompt?.start).toBe(home);
    expect(rigged.stub.tasks.get('taskAAAA')).toMatchObject({
      status: 'done',
      sessionId: '11111111-1111-4111-8111-111111111111',
    });
    expect(existsSync(path.join(context.dirs.run, 'taskAAAA.pid'))).toBe(false);
    expect(readFileSync(path.join(context.dirs.state, 'logs', 'taskAAAA.log'), 'utf8')).toContain(
      'sweepmarker',
    );
  });

  it('[cli-124] the lines of the worker and of claude in a task log start with the UTC time', async () => {
    const { context, startClaude } = await worker('write the report');
    expect(await runWorker(context, 'taskAAAA', { startClaude })).toBe(0);
    const lines = linesOf(
      readFileSync(path.join(context.dirs.state, 'logs', 'taskAAAA.log'), 'utf8'),
    );
    for (const line of lines) expect(line).toMatch(STAMPED);
    expect(lines).toContainEqual(expect.stringMatching(new RegExp(`^${TIME}\\{"type":"result"`)));
    expect(lines).toContainEqual(expect.stringMatching(new RegExp(`^${TIME}ENDED taskAAAA ok$`)));
  });

  it('[cli-071] a task that does not finish by itself goes to needs-me', async () => {
    const { rigged, context, startClaude } = await worker('write the report');
    rigged.stub.patch('taskAAAA', { autoDone: false });
    expect(await runWorker(context, 'taskAAAA', { startClaude })).toBe(0);
    expect(rigged.stub.tasks.get('taskAAAA')?.status).toBe('needs-me');
    expect(await noteTexts(rigged.stub, 'taskAAAA')).not.toContain(NOT_MARKED_DONE);
  });

  it('[cli-093] claude ending without a result fails the task with the exit sentence and no log lines', async () => {
    const { rigged, context, startClaude } = await worker('#fail now');
    expect(await runWorker(context, 'taskAAAA', { startClaude })).toBe(1);
    expect(rigged.stub.tasks.get('taskAAAA')?.status).toBe('needs-me');
    const [text] = await noteTexts(rigged.stub, 'taskAAAA');
    expect(text).toContain('`claude` exited on test-machine before it finished (exit 3).');
    expect(text).toContain('The full log is in the Transcript and on test-machine at ');
    expect(text).not.toContain('End of the log');
    expect(text).not.toContain('{"type"');
  });

  it('[cli-093] an error result fails the task with the plain login sentence and no log lines', async () => {
    const { rigged, context, startClaude } = await worker('#auth now');
    expect(await runWorker(context, 'taskAAAA', { startClaude })).toBe(1);
    const [text] = await noteTexts(rigged.stub, 'taskAAAA');
    expect(text).toContain('Run `claude auth login` on test-machine, then Retry.');
    expect(text).not.toContain('sweepmarker');
    expect(text).not.toContain('{"type"');
  });

  it('[cli-111] claude gets the background-work wait ceiling of 0 even when the environment sets another', async () => {
    const { context, startClaude, entries } = await worker('write the report');
    const rt = {
      ...context.rt,
      env: { ...context.rt.env, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '600000' },
    };
    expect(await runWorker({ ...context, rt }, 'taskAAAA', { startClaude })).toBe(0);
    expect(entries()[0]?.bgWait).toBe('0');
  });

  it.each([
    ['a finished run', 'write the report', 0],
    ['a run whose claude exits non-zero', '#fail now', 1],
  ])(
    '[cli-111] the sleep hold starts before claude and stops once after %s',
    async (_name, prompt, code) => {
      const { context, startClaude, entries } = await worker(prompt);
      const calls: string[] = [];
      const hold = () => {
        calls.push(`start:${entries().length}`);
        return () => calls.push('stop');
      };
      expect(await runWorker(context, 'taskAAAA', { startClaude, keepAwake: hold })).toBe(code);
      expect(calls).toEqual(['start:0', 'stop']);
    },
  );

  it('[cli-111] a run that fails to start never takes the sleep hold', async () => {
    const rigged = await rig({ env: PROCESS });
    const ctx = contextOf(rigged);
    await rigged.stub.addTask({ id: 'taskAAAA', status: 'running', machine: 'test-machine' });
    const hold = vi.fn(() => () => undefined);
    expect(await runWorker(ctx, 'taskAAAA', { keepAwake: hold })).toBe(1);
    expect(hold).not.toHaveBeenCalled();
  });

  it('[cli-071] a task with no directory to run in is failed instead of started', async () => {
    const rigged = await rig({ env: PROCESS });
    const ctx = contextOf(rigged);
    await rigged.stub.addTask({ id: 'taskAAAA', status: 'running', machine: 'test-machine' });
    expect(await runWorker(ctx, 'taskAAAA')).toBe(1);
    expect(rigged.stub.tasks.get('taskAAAA')?.status).toBe('needs-me');
    expect((await noteTexts(rigged.stub, 'taskAAAA'))[0]).toContain('no directory to run in');
  });

  it('[cli-055] the shutdown signal tells the agent to pause, then pauses the task and clears the run files', async () => {
    const { rigged, context, startClaude, entries } = await worker('#hold forever');
    const signals = new EventEmitter();
    const done = runWorker(context, 'taskAAAA', {
      startClaude,
      signals: signals as NodeJS.Process,
    });
    await until(() => entries().some((entry) => entry.kind === 'prompt'), 'the prompt');
    const files = createRunFiles(context.dirs.run);
    expect(files.pidOf('taskAAAA', 'pid')?.id).toBe(process.pid);
    files.requestShutdown('taskAAAA', new Date(Date.now() + 5_000));
    signals.emit('SIGUSR2');
    expect(await done).toBe(0);
    expect(entries().find((entry) => entry.kind === 'later')?.text).toMatch(/shutting down/);
    expect(rigged.stub.tasks.get('taskAAAA')?.status).toBe('todo');
    expect(files.tasksWith('pid')).toEqual([]);
  });

  it('[cli-055] a started worker passes the liveness check of the dispatcher and a stopped one does not', async () => {
    const rigged = await rig({ env: PROCESS });
    const { dirs } = contextOf(rigged);
    const files = createRunFiles(dirs.run);
    files.writeId('taskAAAA', 'pid', process.pid);
    const stale = createRunFiles(dirs.run);
    stale.writeId('taskBBBB', 'pid', 2_147_483_646);
    const { liveWorkerPid } = await import('../src/shutdown/index.js');
    const deps = { files, processes: systemProcessOps };
    expect(liveWorkerPid(deps, 'taskAAAA')).toBe(process.pid);
    expect(liveWorkerPid(deps, 'taskBBBB')).toBeNull();
  });
});

describe('dispatch configuration', () => {
  it('[cli-067] reads lanes, limits and the default lane from config.yaml', async () => {
    const rigged = await rig({
      config:
        'machine: m\nlanes:\n  a:\n    slots: 2\n  b:\n    slots: 1\n    default: true\npauseAfterMinutes: 9\nusageLimits:\n  sevenDay: 70\n',
    });
    const config = loadDispatchConfig(contextOf(rigged).dirs.config);
    expect(config.lanes.map((entry) => [entry.name, entry.slots, entry.default])).toEqual([
      ['a', 2, false],
      ['b', 1, true],
    ]);
    expect(config.pauseAfterMinutes).toBe(9);
    expect(config.usageLimits).toEqual({ sevenDay: 70, priority: 'urgent' });
  });
});

function realpath(target: string): string {
  return path.resolve(target).replace(/^\/private/, '');
}
