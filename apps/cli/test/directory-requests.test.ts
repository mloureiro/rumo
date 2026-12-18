import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { FEATURES, NO_DIRECTORY_IN_PROJECT } from '@rumo/contract';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

import { MAX_DIRS } from '../src/config/schema.js';
import { readLocalDirectories } from '../src/directories/index.js';
import { dropDefaultDirectory } from '../src/update/drop-default-directory.js';
import { tmpDir } from './support/files.js';
import { useRig } from './support/harness.js';

const rig = useRig();
const PROCESS = { RUMO_WORKER_SPAWN: 'process' } as const;

const PROJECT = '00000000-0000-4000-8000-0000000000aa';
const REQUEST = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const PINNED = '11111111-1111-4111-8111-111111111111';

const configText = (cli: { test: { path(...segments: string[]): string } }) =>
  readFileSync(cli.test.path('config', 'config.yaml'), 'utf8');

describe('directory requests from the board', () => {
  it('[cli-038] adds the folder, publishes it with its project and only then answers added', async () => {
    const work = tmpDir();
    const { stub, cli } = await rig({
      exec: () => ({ code: 0, stdout: 'git@github.com:acme/widgets.git\n' }),
    });
    await stub.addDirectoryRequest({ id: REQUEST, projectId: PROJECT, path: work });
    expect(await cli.run('internal', 'dispatch')).toBe(0);

    expect(readLocalDirectories(cli.test.path('config')).entries).toEqual([
      { id: REQUEST, path: work, repo: 'acme/widgets', label: null, lane: null, ciIgnore: [] },
    ]);
    expect(stub.directories.get(REQUEST)?.projectId).toBe(PROJECT);
    expect(stub.directoryAnswers).toEqual([{ id: REQUEST, outcome: 'added' }]);
    const commands = stub.commands();
    expect(commands.indexOf('set-dirs')).toBeGreaterThan(-1);
    expect(commands.indexOf('set-dirs')).toBeLessThan(commands.indexOf('answer-directory-request'));
  });

  it('[cli-038] keeps the folder in the config when the publish fails and answers added on the next tick', async () => {
    const work = tmpDir();
    const { stub, cli } = await rig();
    await stub.addDirectoryRequest({ id: REQUEST, projectId: PROJECT, path: work });
    stub.failOnce('set-dirs');
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(readLocalDirectories(cli.test.path('config')).entries).toHaveLength(1);
    expect(stub.directoryAnswers).toEqual([]);
    expect(stub.directories.size).toBe(0);

    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(readLocalDirectories(cli.test.path('config')).entries).toHaveLength(1);
    expect(stub.directories.get(REQUEST)?.projectId).toBe(PROJECT);
    expect(stub.directoryAnswers).toEqual([{ id: REQUEST, outcome: 'added' }]);
  });

  it('[cli-038] answers a retried request added without listing the folder twice', async () => {
    const work = tmpDir();
    const { stub, cli } = await rig({
      config: `machine: test-machine\ndirs:\n  - id: ${REQUEST}\n    path: ${work}\n`,
    });
    await stub.addDirectoryRequest({ id: REQUEST, projectId: PROJECT, path: work });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(readLocalDirectories(cli.test.path('config')).entries).toHaveLength(1);
    expect(stub.directories.get(REQUEST)?.projectId).toBe(PROJECT);
    expect(stub.directoryAnswers).toEqual([{ id: REQUEST, outcome: 'added' }]);
  });

  it('[cli-038] refuses a folder that is missing, not a folder, already listed or over the limit', async () => {
    const work = tmpDir();
    const file = path.join(work, 'notes.txt');
    writeFileSync(file, 'x');
    const listed = tmpDir();
    const full = Array.from(
      { length: MAX_DIRS - 1 },
      (_, index) =>
        `  - id: 00000000-0000-4000-8000-${String(index).padStart(12, '0')}\n    path: /nowhere/${index}\n`,
    ).join('');
    const { stub, cli } = await rig({
      config: `machine: test-machine\ndirs:\n  - id: ${OTHER}\n    path: ${listed}\n${full}`,
    });
    const cases = [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        path: path.join(work, 'gone'),
        reason: 'not-found',
      },
      { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', path: 'relative/dir', reason: 'not-found' },
      { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', path: file, reason: 'not-a-directory' },
      { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', path: listed, reason: 'already-listed' },
      { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', path: work, reason: 'too-many' },
    ] as const;
    for (const request of cases) {
      await stub.addDirectoryRequest({ id: request.id, projectId: PROJECT, path: request.path });
    }
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.directoryAnswers).toEqual(
      cases.map((request) => ({ id: request.id, outcome: 'refused', reason: request.reason })),
    );
    expect(readLocalDirectories(cli.test.path('config')).entries).toHaveLength(MAX_DIRS);
  });

  it('[cli-038] leaves a request whose path cannot be opened for the next tick', async () => {
    const { stub, cli } = await rig();
    await stub.addDirectoryRequest({
      id: REQUEST,
      projectId: PROJECT,
      path: tmpDir(),
      sealedAs: OTHER,
    });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(stub.directoryAnswers).toEqual([]);
    expect(cli.stdout()).toContain(`directory request ${REQUEST} skipped`);
    expect(readLocalDirectories(cli.test.path('config')).entries).toHaveLength(0);
  });

  it('[cli-038] asks for nothing without the project-directories feature or in a dry run', async () => {
    const old = await rig({
      board: { features: FEATURES.filter((feature) => feature !== 'project-directories') },
    });
    await old.stub.addDirectoryRequest({ id: REQUEST, projectId: PROJECT, path: tmpDir() });
    expect(await old.cli.run('internal', 'dispatch')).toBe(0);
    expect(old.stub.commands()).not.toContain('directory-requests');

    const dry = await rig();
    await dry.stub.addDirectoryRequest({ id: REQUEST, projectId: PROJECT, path: tmpDir() });
    expect(await dry.cli.run('internal', 'dispatch', '--dry-run')).toBe(0);
    expect(dry.stub.commands()).not.toContain('directory-requests');
    expect(dry.stub.directoryAnswers).toEqual([]);
  });
});

describe('claims without a directory', () => {
  it('[cli-064] logs the refusal as a skip and goes on to the next task', async () => {
    const { stub, cli } = await rig({ env: PROCESS });
    stub.refuseClaimsWithoutDirectory();
    await stub.addTask({ id: 'bareAAAA', status: 'todo', priority: 'urgent' });
    await stub.addTask({ id: 'pinnedAA', status: 'todo', directoryId: PINNED });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(cli.stdout()).toContain(`SKIP bareAAAA ${NO_DIRECTORY_IN_PROJECT}`);
    expect(cli.stdout()).not.toContain('LOST bareAAAA');
    expect(stub.tasks.get('bareAAAA')?.status).toBe('todo');
    expect(stub.tasks.get('pinnedAA')?.status).toBe('running');
  });

  it('[cli-064] skips a task with no directory against a server that cannot pick one', async () => {
    const { stub, cli } = await rig({
      env: PROCESS,
      board: { features: FEATURES.filter((feature) => feature !== 'project-directories') },
    });
    await stub.addTask({ id: 'bareAAAA', status: 'todo' });
    await stub.addTask({ id: 'pinnedAA', status: 'todo', directoryId: PINNED });
    expect(await cli.run('internal', 'dispatch')).toBe(0);
    expect(cli.stdout()).toContain('SKIP bareAAAA the server is too old to pick a directory');
    expect(stub.tasks.get('bareAAAA')?.status).toBe('todo');
    expect(stub.tasks.get('pinnedAA')?.status).toBe('running');
  });
});

describe('dropping the default directory from the config of the default directory', () => {
  const dirsOf = (config: string) => ({
    profile: 'default',
    config,
    state: path.join(config, 'state'),
    run: path.join(config, 'run'),
  });
  const run = (config: string) => {
    dropDefaultDirectory(dirsOf(config));
    return parse(readFileSync(path.join(config, 'config.yaml'), 'utf8')) as Record<string, unknown>;
  };

  it('[cli-057] drops default, defaultCwd and the lane cwd and keeps every other key', () => {
    const config = tmpDir();
    writeFileSync(
      path.join(config, 'config.yaml'),
      [
        'machine: m',
        'defaultCwd: /srv/work',
        'maxRunHours: 4',
        'lanes:',
        '  main:',
        '    slots: 2',
        '    cwd: /srv/lane',
        '    default: true',
        'dirs:',
        `  - id: ${PINNED}`,
        '    path: /srv/work',
        '    default: true',
        '    label: Web',
        `  - id: ${OTHER}`,
        '    path: /srv/other',
        '',
      ].join('\n'),
    );
    expect(run(config)).toEqual({
      machine: 'm',
      maxRunHours: 4,
      lanes: { main: { slots: 2, default: true } },
      dirs: [
        { id: PINNED, path: '/srv/work', label: 'Web' },
        { id: OTHER, path: '/srv/other' },
      ],
    });
  });

  it('[cli-057] leaves a config without them untouched and creates none when there is no file', () => {
    const config = tmpDir();
    const text = '# mine\nmachine: m\nmaxRunHours: 4\n';
    writeFileSync(path.join(config, 'config.yaml'), text);
    run(config);
    expect(readFileSync(path.join(config, 'config.yaml'), 'utf8')).toBe(text);

    const empty = tmpDir();
    mkdirSync(path.join(empty, 'state'), { recursive: true });
    dropDefaultDirectory(dirsOf(empty));
    expect(() => readFileSync(path.join(empty, 'config.yaml'))).toThrow();
  });
});

describe('the config no longer takes a default directory', () => {
  it('[cli-040] cleans a profile that still carries the keys before any command writes the config', async () => {
    const work = tmpDir();
    const { cli } = await rig({
      config: [
        'machine: test-machine',
        'defaultCwd: /srv/work',
        'lanes:',
        '  main:',
        '    cwd: /srv/lane',
        '    default: true',
        'dirs:',
        `  - id: ${PINNED}`,
        `    path: ${work}`,
        '    default: true',
        '',
      ].join('\n'),
    });
    expect(await cli.run('config', 'set', 'maxRunHours', '4')).toBe(0);
    expect(parse(configText(cli))).toEqual({
      machine: 'test-machine',
      maxRunHours: 4,
      lanes: { main: { default: true } },
      dirs: [{ id: PINNED, path: work }],
    });
  });

  it('[cli-040] rejects defaultCwd, a lane cwd and a directory default as unknown', async () => {
    const { cli } = await rig();
    expect(await cli.run('config', 'set', 'defaultCwd', '/srv/work')).toBe(2);
    expect(cli.stderr()).toContain('unknown config key "defaultCwd"');
    expect(configText(cli)).not.toContain('defaultCwd');
    cli.reset();
    expect(await cli.run('config', 'set', 'lanes', '{"main":{"cwd":"/srv/lane"}}')).toBe(1);
    expect(cli.stderr()).toContain('lanes.main has no key "cwd"');
  });
});
