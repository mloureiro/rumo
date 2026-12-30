import { describe, expect, it } from 'vitest';

import {
  allRefused,
  anyMachineCanTake,
  consequenceOf,
  hasDirectory,
  isConnected,
  offlineConsequence,
  placeBlock,
  refusalOf,
  groupsOf,
  isOnline,
  resolveRunsOn,
  splitPath,
  typeaheadMatch,
  type MachineDirectories,
  type RunsOnGroup,
} from '../src/components/runs-on/runs-on-model.js';

const NOW = 1_000_000_000;
const CURRENT = { clientStatus: 'current', clientVersion: '0.10.2' } as const;
const ready = (...paths: string[]): MachineDirectories => ({
  status: 'ready',
  directories: paths.map((path, index) => ({ id: `${path}#${index}`, path })),
});

describe('isOnline', () => {
  it('[web-111] counts a sighting exactly at the window as online and one second later as offline', () => {
    expect(isOnline(NOW - 270_000, 270, NOW)).toBe(true);
    expect(isOnline(NOW - 271_000, 270, NOW)).toBe(false);
  });

  it('[web-111] treats a machine never seen as offline', () => {
    expect(isOnline(null, 270, NOW)).toBe(false);
  });
});

describe('groupsOf', () => {
  const machines = [
    { name: 'b-online', lastSeenAt: NOW - 1000 },
    { name: 'a-offline', lastSeenAt: NOW - 3_600_000 },
    { name: 'c-online', lastSeenAt: NOW - 2000 },
    { name: 'empty', lastSeenAt: NOW },
  ].map((machine) => ({ ...machine, ...CURRENT }));
  const listings = new Map<string, MachineDirectories>([
    ['b-online', ready('/z', '/a')],
    ['a-offline', ready('/x')],
    ['c-online', { status: 'loading' }],
    ['empty', ready()],
  ]);

  it('[web-111] orders online machines first, then by name, sorts paths and drops machines with none', () => {
    const groups = groupsOf(machines, listings, 270, NOW);

    expect(groups.map((group) => group.machine)).toEqual(['b-online', 'c-online', 'a-offline']);
    const first = groups[0]?.listing;
    expect(first?.status === 'ready' && first.directories.map((d) => d.path)).toEqual(['/a', '/z']);
  });

  it('[web-111] keeps a machine whose directories are loading or failed', () => {
    const groups = groupsOf(
      [{ name: 'm', lastSeenAt: null, ...CURRENT }],
      new Map<string, MachineDirectories>([['m', { status: 'failed' }]]),
      null,
      NOW,
    );

    expect(groups.map((group) => group.listing.status)).toEqual(['failed']);
  });

  it('[web-111] carries no online state without presence and orders by name only', () => {
    const groups = groupsOf(machines, listings, null, NOW);

    expect(groups.map((group) => group.online)).toEqual([null, null, null]);
    expect(groups.map((group) => group.machine)).toEqual(['a-offline', 'b-online', 'c-online']);
  });
});

describe('resolveRunsOn and consequenceOf', () => {
  const groups: readonly RunsOnGroup[] = [
    { machine: 'laptop', lastSeenAt: NOW, online: true, listing: ready('/code') },
    { machine: 'mini', lastSeenAt: null, online: false, listing: ready('/work') },
    { machine: 'plain', lastSeenAt: null, online: null, listing: ready('/plain') },
  ];
  const laptop = { machine: 'laptop', directoryId: '/code#0' };
  const mini = { machine: 'mini', directoryId: '/work#0' };

  it('[web-111] keeps a listed value, drops an unlisted one once loaded and keeps anything while loading', () => {
    const stale = { machine: 'laptop', directoryId: 'gone' };

    expect(resolveRunsOn(laptop, groups, true)).toBe(laptop);
    expect(resolveRunsOn(stale, groups, true)).toBeNull();
    expect(resolveRunsOn(stale, groups, false)).toBe(stale);
    expect(resolveRunsOn({ machine: 'revoked', directoryId: '/code#0' }, groups, true)).toBeNull();
    expect(resolveRunsOn(null, groups, true)).toBeNull();
  });

  it('[web-111] keeps a stored place while its machine could not list its directories', () => {
    const failed: readonly RunsOnGroup[] = [
      ...groups,
      { machine: 'broken', lastSeenAt: NOW, online: true, listing: { status: 'failed' } },
    ];
    const pinned = { machine: 'broken', directoryId: '/repo#0' };

    expect(resolveRunsOn(pinned, failed, true)).toBe(pinned);
  });

  it('[web-111] names the consequence of each choice', () => {
    expect(consequenceOf('ready', null, groups)).toEqual({ kind: 'any' });
    expect(consequenceOf('ready', laptop, groups)).toEqual({
      kind: 'pinned',
      machine: 'laptop',
      path: '/code',
    });
    expect(consequenceOf('ready', mini, groups)).toEqual({
      kind: 'pinned-offline',
      machine: 'mini',
      path: '/work',
      lastSeenAt: null,
    });
    expect(consequenceOf('ready', { machine: 'plain', directoryId: '/plain#0' }, groups).kind).toBe(
      'pinned',
    );
    expect(consequenceOf('no-machine', null, [])).toEqual({ kind: 'no-machine' });
    expect(consequenceOf('machines-failed', null, [])).toEqual({ kind: 'machines-failed' });
  });
});

describe('typeaheadMatch', () => {
  const paths = ['~/code/rumo', '~/workspace/rumo', '/srv/data'];

  it('[web-111] matches the start of the path with or without its root', () => {
    expect(typeaheadMatch(paths, '~/w')).toBe(1);
    expect(typeaheadMatch(paths, 'code')).toBe(0);
    expect(typeaheadMatch(paths, 'SRV')).toBe(2);
  });

  it('[web-111] matches nothing for an empty or unknown prefix', () => {
    expect(typeaheadMatch(paths, '')).toBeNull();
    expect(typeaheadMatch(paths, 'zzz')).toBeNull();
  });
});

describe('splitPath', () => {
  it('keeps the last segment apart so a long path can shorten in the middle', () => {
    expect(splitPath('~/workspace/rumo')).toEqual({ head: '~/workspace', tail: '/rumo' });
    expect(splitPath('/work/repo/')).toEqual({ head: '/work', tail: '/repo/' });
    expect(splitPath('rumo')).toEqual({ head: '', tail: 'rumo' });
  });
});

describe('directory facts', () => {
  const group = (machine: string, listing: MachineDirectories): RunsOnGroup => ({
    machine,
    lastSeenAt: NOW,
    online: true,
    listing,
  });
  const used = (...paths: string[]): MachineDirectories => ({
    status: 'ready',
    directories: paths.map((path, index) => ({
      id: `${path}#${index}`,
      path,
      lastUsedAt: index === 0 ? '2026-12-18T10:00:00.000Z' : null,
    })),
  });

  it.each([
    ['no group', [], false, false],
    ['one machine with one directory', [group('a', ready('/x'))], true, true],
    ['one machine with several used', [group('a', used('/x', '/y'))], true, true],
    ['one machine with several unused', [group('a', ready('/x', '/y'))], true, false],
    [
      'two machines, each with several unused',
      [group('a', ready('/x', '/y')), group('b', ready('/x', '/y'))],
      true,
      false,
    ],
    [
      'two machines, one with a single directory',
      [group('a', ready('/x', '/y')), group('b', ready('/z'))],
      true,
      true,
    ],
    [
      'a machine still loading next to one with several unused',
      [group('a', ready('/x', '/y')), group('b', { status: 'loading' })],
      true,
      true,
    ],
    [
      'a machine that failed next to one with several unused',
      [group('a', ready('/x', '/y')), group('b', { status: 'failed' })],
      true,
      true,
    ],
  ] as const)('%s: hasDirectory %s, anyMachineCanTake %s', (_, groups, has, takes) => {
    expect(hasDirectory(groups)).toBe(has);
    expect(anyMachineCanTake(groups)).toBe(takes);
  });
});

describe('placeBlock', () => {
  const facts = {
    state: 'ready',
    loaded: true,
    hasDirectory: true,
    anyMachineCanTake: true,
    allRefused: undefined,
  } as const;
  const pinned = { machine: 'a', directoryId: 'd' };

  it.each([
    ['a project with no directory', { ...facts, hasDirectory: false }, pinned, 'no-directory'],
    [
      'a project with no directory on Any machine',
      { ...facts, hasDirectory: false },
      null,
      'no-directory',
    ],
    ['Any machine nobody can take', { ...facts, anyMachineCanTake: false }, null, 'any-untakeable'],
    [
      'a pinned place where Any machine is untakeable',
      { ...facts, anyMachineCanTake: false },
      pinned,
      null,
    ],
    ['Any machine with a machine that can take it', facts, null, null],
    ['lists still loading', { ...facts, loaded: false, hasDirectory: false }, null, null],
    [
      'no machine connected',
      { ...facts, state: 'no-machine', hasDirectory: false },
      null,
      'no-machine',
    ],
    [
      'machines failed to load',
      { ...facts, state: 'machines-failed', hasDirectory: false },
      null,
      null,
    ],
    [
      'directories not offered',
      { ...facts, state: 'unsupported', hasDirectory: false },
      null,
      null,
    ],
    ['every machine refused on Any machine', { ...facts, allRefused: 'no' }, null, 'any-refused'],
    [
      'every machine refused, ahead of Any machine nobody can take',
      { ...facts, allRefused: 'no', anyMachineCanTake: false },
      null,
      'any-refused',
    ],
    ['a pinned place with every machine refused', { ...facts, allRefused: 'no' }, pinned, null],
  ] as const)('%s blocks as %s', (_, given, value, expected) => {
    expect(placeBlock(given, value)).toBe(expected);
  });

  it('puts the block ahead of the pinned and Any consequences', () => {
    expect(consequenceOf('ready', null, [], undefined, 'no-directory')).toEqual({
      kind: 'no-directory',
    });
    expect(consequenceOf('ready', null, [], undefined, 'any-untakeable')).toEqual({
      kind: 'any-untakeable',
    });
    expect(consequenceOf('no-machine', null, [], undefined, 'no-directory')).toEqual({
      kind: 'no-machine',
    });
  });
});

describe('machines that are away', () => {
  const HOUR = 3_600_000;
  const away = { name: 'away', lastSeenAt: NOW - HOUR, ...CURRENT };
  const here = { name: 'here', lastSeenAt: NOW, ...CURRENT };
  const consequence = (
    machines: readonly (typeof away)[],
    listings: readonly (readonly [string, MachineDirectories])[],
    window: number | null = 270,
  ) =>
    offlineConsequence(
      groupsOf(machines, new Map(listings), window, NOW),
      isConnected(machines, window, NOW),
    );
  const holder = { kind: 'holder-offline', machine: 'away', lastSeenAt: NOW - HOUR };

  it.each([
    [
      'the only folder is on a machine that is away',
      [away, here],
      [
        ['away', ready('/a')],
        ['here', ready()],
      ],
      holder,
    ],
    ['every machine is away', [away], [['away', ready('/a')]], { kind: 'none-connected' }],
    [
      'a connected machine has a folder',
      [away, here],
      [
        ['away', ready('/a')],
        ['here', ready('/b')],
      ],
      null,
    ],
    [
      'the folders of the connected machine are still loading',
      [away, here],
      [
        ['away', ready('/a')],
        ['here', { status: 'loading' }],
      ],
      null,
    ],
    [
      'the folders of the machine that is away could not be read',
      [away, here],
      [
        ['away', { status: 'failed' }],
        ['here', ready()],
      ],
      null,
    ],
  ] as const)('[web-630] %s', (_, machines, listings, expected) => {
    expect(consequence(machines, listings)).toEqual(expected);
  });

  it('[web-630] says nothing when the server does not tell which machines are online', () => {
    expect(consequence([away], [['away', ready('/a')]], null)).toBeNull();
  });

  it('[web-695] a stopped machine seen just now is neither online nor connected', () => {
    const stopped = { ...here, stopped: { reason: 'crash', since: NOW } as const };

    expect(groupsOf([stopped], new Map([['here', ready('/b')]]), 270, NOW)[0]?.online).toBe(false);
    expect(isConnected([stopped], 270, NOW)).toBe(false);
  });

  it('[web-630] a connected machine the server refuses does not count as connected', () => {
    expect(isConnected([{ ...here, clientStatus: 'incompatible' }], 270, NOW)).toBe(false);
  });
});

describe('a refused machine', () => {
  const HOUR = 3_600_000;
  const sentence = 'This server no longer accepts CLI 0.7.4. Install 0.10.2 on old.';
  const machine = (
    name: string,
    clientStatus: 'current' | 'outdated' | 'unknown' | 'incompatible',
    lastSeenAt = NOW,
  ) => ({ name, clientStatus, clientVersion: '0.7.4', lastSeenAt });
  const listed = (...names: string[]) =>
    new Map<string, MachineDirectories>(names.map((name) => [name, ready(`/${name}`)]));
  const groupsFor = (...machines: ReturnType<typeof machine>[]) =>
    groupsOf(machines, listed(...machines.map((entry) => entry.name)), 270, NOW, '0.10.2');

  it.each([
    ['current', 'current', NOW, undefined],
    ['outdated', 'outdated', NOW, undefined],
    ['never reported', 'unknown', NOW, undefined],
    ['refused', 'incompatible', NOW, sentence],
    ['offline', 'current', NOW - HOUR, undefined],
    ['refused and offline', 'incompatible', NOW - HOUR, sentence],
  ] as const)('[web-532] a machine that is %s', (_, status, seen, refused) => {
    const groups = groupsFor(machine('old', status, seen));
    const value = { machine: 'old', directoryId: '/old#0' };

    expect(groups[0]?.refused).toBe(refused);
    expect(resolveRunsOn(value, groups, true)).toBe(refused === undefined ? value : null);
  });

  it.each([
    [null, '0.10.2', "This server no longer accepts this machine's CLI. Install 0.10.2 on old."],
    ['0.7.4', null, 'This server no longer accepts CLI 0.7.4. Update the CLI on old.'],
  ])('[web-532] with version %s and install %s says what it knows', (version, install, said) => {
    expect(
      refusalOf({ name: 'old', clientStatus: 'incompatible', clientVersion: version }, install),
    ).toBe(said);
  });

  it('[web-532] Any machine leaves a refused machine out, and says why when all are refused', () => {
    const one = groupsFor(machine('old', 'incompatible'), machine('new', 'current'));
    const all = groupsFor(machine('old', 'incompatible'));

    expect([anyMachineCanTake(one), allRefused(one)]).toEqual([true, undefined]);
    expect([anyMachineCanTake(all), allRefused(all)]).toEqual([false, sentence]);
    expect(allRefused([])).toBeUndefined();
    expect(consequenceOf('ready', null, all, undefined, 'any-refused')).toEqual({
      kind: 'any-refused',
      sentence,
    });
  });
});
