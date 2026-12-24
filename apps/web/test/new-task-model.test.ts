import type { WireSchedule } from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { describe, expect, it } from 'vitest';

import { isApplePlatform } from '../src/components/platform.js';
import {
  buildCreate,
  chosenEpic,
  emptyForm,
  formProblems,
  moreOptionsOpen,
  moreOptionsSummary,
  whenSentence,
  type NewTaskForm,
} from '../src/new-task/new-task-model.js';
import { attemptTaskField, openPrompt } from '../src/tasks/card-model.js';
import { decryptSchedule } from '../src/routes/automation/schedule-model.js';
import { OWNER_KEYS } from './board-world.js';

const form = (change: Partial<NewTaskForm> = {}): NewTaskForm => ({
  ...emptyForm('UTC'),
  prompt: 'go',
  ...change,
});

describe('More options', () => {
  it('[web-061] summarises the non-default values in order, or says everything is at its default', () => {
    expect(moreOptionsSummary(form())).toBe(
      'Model, effort, agent, lane and auto-done at their defaults',
    );
    expect(
      moreOptionsSummary(
        form({ model: 'opus', effort: 'high', agent: 'reviewer', lane: 'ui', autoDone: true }),
      ),
    ).toBe('Opus · High effort · Agent reviewer · Lane ui · Auto-done');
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

  it('[web-142] names the epic first in the collapsed summary', () => {
    expect(moreOptionsSummary(form({ model: 'opus' }), 'Launch')).toBe('Epic Launch · Opus');
    expect(moreOptionsSummary(form(), 'Launch')).toBe('Epic Launch');
    expect(moreOptionsSummary(form(), null)).toBe(
      'Model, effort, agent, lane and auto-done at their defaults',
    );
  });

  it('[web-148] names the tasks waited for after the epic and leaves them out at zero', () => {
    expect(moreOptionsSummary(form({ model: 'opus' }), 'Launch', 2)).toBe(
      'Epic Launch · waits for 2 · Opus',
    );
    expect(moreOptionsSummary(form(), null, 1)).toBe('waits for 1');
    expect(moreOptionsSummary(form(), null, 0)).toBe(
      'Model, effort, agent, lane and auto-done at their defaults',
    );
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
