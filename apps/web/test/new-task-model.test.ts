import type { WireSchedule } from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { describe, expect, it } from 'vitest';

import { isApplePlatform } from '../src/components/platform.js';
import type { RunsOnGroup } from '../src/components/runs-on/index.js';
import {
  buildCreate,
  chosenEpic,
  createReason,
  emptyForm,
  formProblems,
  moreOptionsOpen,
  moreOptionsSummary,
  restoreForm,
  skillsFor,
  timezoneChoices,
  whenSentence,
  withoutUnresolvedNone,
  type NewTaskForm,
} from '../src/new-task/new-task-model.js';
import { NONE_CHOICE } from '../src/run-defaults/index.js';
import { attemptTaskField, openPrompt } from '../src/tasks/card-model.js';
import { decryptSchedule } from '../src/routes/automation/schedule-model.js';
import { OWNER_KEYS } from './board-world.js';

const form = (change: Partial<NewTaskForm> = {}): NewTaskForm => ({
  ...emptyForm('UTC'),
  prompt: 'go',
  ...change,
});

describe('why Create task is off', () => {
  const place = { block: null, holderOffline: false, project: 'Docs' } as const;

  it.each([
    ['nothing is wrong', form(), {}, place, null],
    ['the prompt is empty', form({ prompt: ' ' }), {}, place, 'Write the prompt.'],
    [
      'the project has no directory',
      form(),
      {},
      { ...place, block: 'no-directory' },
      'Docs has no directory yet.',
    ],
    [
      'the only machine with a folder is away',
      form(),
      {},
      { ...place, holderOffline: true },
      'No connected machine has a folder for Docs.',
    ],
    [
      'Later has a time in the past',
      form({ when: 'later' }),
      { startAt: 'Pick a later time.' },
      place,
      'Pick a later time.',
    ],
    ['a hidden field is wrong', form(), { lane: 'bad' }, place, 'Check More options.'],
    [
      'a repeating field is wrong',
      form({ when: 'repeating' }),
      { every: 'bad' },
      place,
      'Check Repeating.',
    ],
  ] as const)('[web-631] %s', (_, given, problems, facts, expected) => {
    expect(createReason(given, problems, facts)).toBe(expected);
  });
});

describe('the skills offered in the prompt', () => {
  const home = ['', 'home', 'ana'].join('/');
  const group = (machine: string, path: string, refused?: string): RunsOnGroup => ({
    machine,
    online: true,
    lastSeenAt: 1,
    ...(refused === undefined ? {} : { refused }),
    listing: { status: 'ready', directories: [{ id: `${machine}-dir`, path }] },
  });
  const catalogs = new Map([
    [
      'laptop',
      JSON.stringify({
        skills: [{ name: 'review' }],
        dirs: { [`${home}/repo`]: [{ name: 'deploy' }], [`${home}/other`]: [{ name: 'hidden' }] },
      }),
    ],
    ['mini', JSON.stringify({ skills: [{ name: 'review' }, { name: 'audit' }] })],
  ]);
  const groups = [group('laptop', `${home}/repo`), group('mini', '/srv/repo')];
  const named = (place: Parameters<typeof skillsFor>[2], from = groups) =>
    skillsFor(catalogs, from, place).map((skill) => `${skill.name} ${skill.from}`);

  it('[web-632] Any machine joins every machine in scope and says where each skill comes from', () => {
    expect(named(null)).toEqual(['audit mini', 'deploy ~/repo', 'review laptop']);
  });

  it('[web-632] a pinned directory offers only the skills of its machine and its own', () => {
    expect(named({ machine: 'mini', directoryId: 'mini-dir' })).toEqual([
      'audit mini',
      'review mini',
    ]);
  });

  it('[web-632] a refused machine offers none', () => {
    expect(named(null, [group('laptop', `${home}/repo`, 'too old')])).toEqual([]);
  });
});

describe('timezones', () => {
  it('[web-062] offers the current one first, UTC and each zone once', () => {
    const zones = timezoneChoices('Europe/Lisbon');
    expect(zones.slice(0, 2)).toEqual(['Europe/Lisbon', 'UTC']);
    expect(new Set(zones).size).toBe(zones.length);
    expect(timezoneChoices('')[0]).toBe('UTC');
  });
});

describe('More options', () => {
  it('[web-061] summarises the non-default values in order and nothing at the defaults', () => {
    expect(moreOptionsSummary(form())).toBe('');
    expect(
      moreOptionsSummary(
        form({ model: 'opus', effort: 'high', agent: 'reviewer', lane: 'ui', autoDone: true }),
      ),
    ).toBe('Opus · high effort · Agent reviewer · Lane ui · Auto-done');
  });

  it('[web-469] names the follow-up switch after auto-done and opens for it', () => {
    const on = form({ autoDone: true, startsFollowUps: true });
    expect(moreOptionsSummary(on)).toBe('Auto-done · Starts follow-ups');
    expect(moreOptionsOpen(form({ startsFollowUps: true }), {})).toBe(true);
  });

  it('[web-061] opens for any non-default value or a problem in it, and stays closed otherwise', () => {
    expect(moreOptionsOpen(form(), {})).toBe(false);
    expect(moreOptionsOpen(form({ labels: 'ui' }), {})).toBe(false);
    for (const change of [
      { model: 'opus' },
      { effort: 'low' },
      { agent: 'a' },
      { lane: 'ui' },
      { autoDone: true },
    ] as const) {
      expect(moreOptionsOpen(form(change), {})).toBe(true);
    }
    expect(moreOptionsOpen(form(), { lane: 'bad' })).toBe(true);
    expect(moreOptionsOpen(form(), { agent: 'bad' })).toBe(true);
  });
});

describe('whenSentence()', () => {
  const now = new Date('2026-12-01T08:00').getTime();
  const at = '2026-12-01T09:30';
  const time = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  it.each([
    [{ when: 'now' }, 0, 'The next free worker starts it.'],
    [{ when: 'now' }, 1, 'The next free worker starts it. It also waits for another task.'],
    [{ when: 'backlog' }, 1, 'Parked. No worker takes it until you move it to Todo.'],
    [{ when: 'later' }, 0, null],
    [{ when: 'later', startAt: at }, 0, `Goes to Todo and starts ${time}.`],
    [{ when: 'repeating' }, 0, 'Creates a schedule.'],
    [{ when: 'repeating', startAt: at }, 0, `Creates a schedule. Its first task starts ${time}.`],
    [
      { when: 'repeating', repeat: 'crons', startAt: at },
      0,
      `Creates a schedule. Its first task starts at the first cron time from ${time}.`,
    ],
    [
      { when: 'repeating', repeat: 'after', startAt: at },
      0,
      'Creates a schedule. Its first task starts after the schedule you pick.',
    ],
  ] as const)('[web-062] %o waiting for %i', (change, waitsFor, sentence) => {
    expect(whenSentence(form(change), waitsFor, now)).toBe(sentence);
  });
});

describe('formProblems()', () => {
  it('[web-062] does not judge the First run that After another schedule hides', () => {
    const after = form({ when: 'repeating', repeat: 'after', afterId: 's1', startAt: 'nonsense' });

    expect(formProblems(after)).toEqual({});
  });
});

describe('chosenEpic()', () => {
  const epics = [
    { id: 'e1', projectId: 'p1', label: 'Launch', closed: false },
    { id: 'e2', projectId: 'p1', label: 'Retired', closed: true },
    { id: 'e3', projectId: 'p2', label: 'Elsewhere', closed: false },
  ];

  it.each([
    ['follows the header choice while nothing was picked', null, 'e1', 'p1', 'e1'],
    ['takes what was picked over the header choice', 'e1', null, 'p1', 'e1'],
    ['stays empty after No epic was picked', '', 'e1', 'p1', ''],
    ['follows a closed header choice', null, 'e2', 'p1', 'e2'],
    ['keeps a closed epic that was picked while it was the current value', 'e2', 'e2', 'p1', 'e2'],
    ['stays empty after No epic was picked over a closed header choice', '', 'e2', 'p1', ''],
    ["ignores a header choice of another project than the dialog's", null, 'e3', 'p1', ''],
    ['ignores a pick that no longer exists', 'gone', null, 'p1', ''],
    ['is empty when nothing is chosen anywhere', null, null, 'p1', ''],
  ])('[web-142] %s', (_name, picked, filtered, projectId, expected) => {
    expect(chosenEpic(epics, projectId, picked, filtered)).toBe(expected);
  });

  it('[web-148] names the tasks waited for first and leaves them out at zero', () => {
    expect(moreOptionsSummary(form({ model: 'opus' }), 2)).toBe('waits for 2 · Opus');
    expect(moreOptionsSummary(form(), 1)).toBe('waits for 1');
    expect(moreOptionsSummary(form(), 0)).toBe('');
  });
});

describe('create request', () => {
  const ID = 'task-1';

  it('[web-084] carries place only when both the machine and the directory are set', async () => {
    const keys = await OWNER_KEYS;
    const pinned = await buildCreate(keys, form({ machine: 'laptop', directoryId: 'dir' }), ID);
    expect(pinned.place).toEqual({ machine: 'laptop', directoryId: 'dir' });

    for (const change of [
      { machine: 'laptop', directoryId: null },
      { machine: 'laptop', directoryId: '' },
      { machine: '', directoryId: 'dir' },
    ] as const) {
      expect(await buildCreate(keys, form(change), ID)).not.toHaveProperty('place');
    }
  });

  it('[web-062] a repeating create opens for its schedule and every occurrence', async () => {
    const keys = await OWNER_KEYS;
    const create = await buildCreate(
      keys,
      form({
        when: 'repeating',
        repeat: 'interval',
        title: 'Nightly',
        agent: 'reviewer',
        icon: 'moon',
        labels: 'ops',
        machine: 'laptop',
        directoryId: 'dir',
      }),
      ID,
    );
    const occurrence = { id: 'occurrence-1', scheduleId: ID };
    const fields = ['title', 'icon', 'labels', 'agent'] as const;
    const envelopes = [create.title, create.icon, create.labels, create.agent];
    const opened = await Promise.all(
      fields.map((field, index) => attemptTaskField(keys, field, occurrence, envelopes[index])),
    );
    expect(opened).toEqual(['Nightly', 'moon', JSON.stringify(['ops']), 'reviewer']);

    const prompt = await openPrompt(keys, {
      ...occurrence,
      input: create.input,
      createdBy: 'user',
      directoryId: 'dir',
      agent: create.agent ?? null,
    });
    expect(prompt?.text).toBe('go');

    const view = await decryptSchedule(keys, {
      id: ID,
      title: create.title,
      input: create.input,
      agent: create.agent ?? null,
      directoryId: 'dir',
    } as WireSchedule);
    expect(view.title).toBe('Nightly');
    expect(view.prompt).toBe('go');
  });

  it('[web-062] a create that does not repeat stays sealed for its task', async () => {
    const keys = await OWNER_KEYS;
    const create = await buildCreate(keys, form({ title: 'Once' }), ID);
    expect(await open(keys, bindings.title({ task: ID }), create.title)).toBe('Once');
    await expect(open(keys, bindings.title({ schedule: ID }), create.title)).rejects.toThrow();
  });
});

describe('a model and effort left to Claude Code', () => {
  const none = form({ model: NONE_CHOICE, effort: NONE_CHOICE });

  it.each([
    ['a task', {}],
    ['a repeating create', { when: 'repeating' }],
  ] as const)(
    '[web-751] %s sends no key for Default, null for none and a value as itself',
    async (_case, change) => {
      const keys = await OWNER_KEYS;
      const sent = async (values: Partial<NewTaskForm>) =>
        buildCreate(keys, form({ ...change, ...values }), 'task-1');

      const unset = await sent({});
      expect(unset).not.toHaveProperty('model');
      expect(unset).not.toHaveProperty('effort');
      expect(await sent({ model: NONE_CHOICE, effort: NONE_CHOICE })).toMatchObject({
        model: null,
        effort: null,
      });
      expect(await sent({ model: 'opus', effort: 'high' })).toMatchObject({
        model: 'opus',
        effort: 'high',
      });
    },
  );

  it.each([
    ['no default resolves', { model: null, effort: null }, ['', '']],
    ['only the model has a default', { model: 'opus', effort: null }, [NONE_CHOICE, '']],
    ['the defaults are not known yet', undefined, [NONE_CHOICE, NONE_CHOICE]],
  ] as const)(
    '[web-752] a restored draft holding none, when %s',
    (_case, applied, [model, effort]) => {
      const restored = restoreForm(JSON.stringify(none), emptyForm('UTC'));

      expect(withoutUnresolvedNone(restored, applied)).toMatchObject({ model, effort });
    },
  );

  it('[web-753] is named in the closed More options summary and opens More options', () => {
    expect(moreOptionsSummary(none)).toBe('Claude Code default model · Claude Code default effort');
    expect(moreOptionsOpen(none, {})).toBe(true);
  });
});

describe('isApplePlatform', () => {
  it('[web-061] reads the user agent data platform first, then the navigator platform', () => {
    expect(isApplePlatform({ userAgentData: { platform: 'macOS' } })).toBe(true);
    expect(isApplePlatform({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel' })).toBe(
      false,
    );
    expect(isApplePlatform({ userAgentData: { platform: '' }, platform: 'MacIntel' })).toBe(true);
    expect(isApplePlatform({ platform: 'iPhone' })).toBe(true);
    expect(isApplePlatform({ platform: 'Linux x86_64' })).toBe(false);
    expect(isApplePlatform({})).toBe(false);
  });
});
