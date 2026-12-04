import { describe, expect, it } from 'vitest';

import { isApplePlatform } from '../src/components/platform.js';
import {
  WHEN_KINDS,
  buildCreate,
  buildWhen,
  emptyForm,
  moreOptionsOpen,
  moreOptionsSummary,
  restoreForm,
  type NewTaskForm,
} from '../src/new-task/new-task-model.js';
import { OWNER_KEYS } from './board-world.js';

const form = (change: Partial<NewTaskForm> = {}): NewTaskForm => ({
  ...emptyForm('UTC'),
  prompt: 'go',
  ...change,
});

describe('When', () => {
  it('[web-062] offers Now, Later, Repeating and Backlog, and an old Needs me draft restores as Now', () => {
    expect(WHEN_KINDS).toEqual(['now', 'later', 'repeating', 'backlog']);
    expect(
      restoreForm(JSON.stringify({ prompt: 'x', when: 'needs-me' }), emptyForm('UTC')).when,
    ).toBe('now');
  });

  it('[web-062] Backlog sends backlog', () => {
    expect(buildWhen(form({ when: 'backlog' }))).toEqual({ ok: true, when: 'backlog' });
  });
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
