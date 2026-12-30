import { describe, expect, it } from 'vitest';

import {
  accountValue,
  countValue,
  devicesValue,
  notificationsValue,
  projectsValue,
  serversValue,
  taskDefaultsValue,
  themeValue,
} from '../src/routes/settings/section-values.js';

describe('the values of the Settings index', () => {
  it.each([
    ['account while loading', accountValue('alex', undefined), null],
    ['account without a passkey', accountValue('alex', 0), 'alex'],
    ['account with one passkey', accountValue('alex', 1), 'alex · 1 passkey'],
    ['account with several passkeys', accountValue('alex', 2), 'alex · 2 passkeys'],
    ['devices while loading or not offered', devicesValue(undefined), null],
    ['no device', devicesValue([]), null],
    ['one device', devicesValue([{ kind: 'session' }]), '1 sign-in'],
    [
      'several kinds of device',
      devicesValue([{ kind: 'session' }, { kind: 'machine' }, { kind: 'machine' }]),
      '1 sign-in, 2 machines',
    ],
    ['paired apps', devicesValue([{ kind: 'paired' }, { kind: 'paired' }]), '2 paired apps'],
    ['notifications while loading', notificationsValue(undefined, 'granted', false), null],
    ['notifications off', notificationsValue(false, 'denied', false), 'Off'],
    ['notifications allowed', notificationsValue(true, 'granted', false), 'On'],
    ['notifications in a wrapper', notificationsValue(true, 'default', true), 'On'],
    [
      'notifications not yet allowed',
      notificationsValue(true, 'default', false),
      'On · not allowed in this browser yet',
    ],
    [
      'notifications blocked',
      notificationsValue(true, 'denied', false),
      'On · blocked in this browser',
    ],
    [
      'notifications unsupported',
      notificationsValue(true, 'unsupported', false),
      'On · this browser cannot show them',
    ],
    ['theme while loading', themeValue(null, 'System'), null],
    ['theme', themeValue('Indigo', 'System'), 'Indigo · System'],
    ['projects while loading or not offered', projectsValue(undefined), null],
    ['no project', projectsValue([]), null],
    ['one project', projectsValue([{ archived: false }]), '1 project'],
    [
      'projects and an archived one',
      projectsValue([{ archived: false }, { archived: false }, { archived: true }]),
      '3 projects, 1 archived',
    ],
    ['only archived projects', projectsValue([{ archived: true }]), '1 project, 1 archived'],
    ['a count while loading or not offered', countValue(undefined, 'rule', 'rules'), null],
    ['a count of zero', countValue(0, 'rule', 'rules'), null],
    ['a count of one', countValue(1, 'rule', 'rules'), '1 rule'],
    ['a count of several', countValue(3, 'rule', 'rules'), '3 rules'],
    ['servers while loading', serversValue(undefined), null],
    ['no server', serversValue([]), null],
    ['a server still checking', serversValue([{ name: 'Home', word: null }]), null],
    [
      'several servers',
      serversValue([
        { name: 'Home', word: 'Online' },
        { name: 'Work', word: 'Signed out' },
      ])
        ?.map((server) => `${server.name} ${server.word}`)
        .join(' · '),
      'Home Online · Work Signed out',
    ],
  ])('[web-537] %s', (_case, value, shown) => {
    expect(value).toBe(shown);
  });

  it.each([
    ['a model and an effort', { model: 'opus', effort: 'high' as const }, 'Opus · high effort'],
    ['a model only', { model: 'opus', effort: null }, 'Opus'],
    ['an effort only', { model: null, effort: 'high' as const }, 'high effort'],
    ['neither', { model: null, effort: null }, 'Claude Code decides'],
    ['nothing loaded or not offered', undefined, null],
  ])('[web-739] task defaults with %s', (_case, account, shown) => {
    expect(taskDefaultsValue(account)).toBe(shown);
  });
});
