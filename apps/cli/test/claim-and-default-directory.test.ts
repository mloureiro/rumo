import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { FEATURES, NO_DIRECTORY_IN_PROJECT } from '@rumo/contract';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

import { dropDefaultDirectory } from '../src/update/drop-default-directory.js';
import { tmpDir } from './support/files.js';
import { useRig } from './support/harness.js';

const rig = useRig();
const PROCESS = { RUMO_WORKER_SPAWN: 'process' } as const;

const OTHER = '33333333-3333-4333-8333-333333333333';
const PINNED = '11111111-1111-4111-8111-111111111111';

const configText = (cli: { test: { path(...segments: string[]): string } }) =>
  readFileSync(cli.test.path('config', 'config.yaml'), 'utf8');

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
