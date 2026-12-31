import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  NONE_CHOICE,
  newTaskRunOptions,
  resolveRunDefaults,
  runDefaultOptions,
  type RunDefaultsAnswer,
} from '../src/run-defaults/index.js';
import { frozenClock } from './board-world.js';
import { rowOf } from './page-helpers.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';
import { PROJECT_HOME, PROJECT_WORK } from './task-world.js';

const OLD = '99999999-9999-4999-8999-999999999993';
const LONG = '99999999-9999-4999-8999-999999999994';
const PAGE = '/settings/defaults';

let world: PagesWorld;

const render = (path = PAGE) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

const pill = (name: 'Model' | 'Effort') =>
  screen.findByRole('combobox', { name: new RegExp(`^${name}:`) });

const pick = async (
  user: ReturnType<typeof render>['user'],
  name: 'Model' | 'Effort',
  option: string,
): Promise<void> => {
  await user.click(await pill(name));
  await user.click(
    within(await screen.findByRole('listbox', { name })).getByRole('option', { name: option }),
  );
};

const toasts = (): Element[] => [...document.querySelectorAll('.rumo-toasts [role="alert"]')];

beforeEach(() => {
  world = new PagesWorld({ session: 'not-required' });
  world.features = ['projects', 'run-defaults'];
  world.projects = [
    { id: PROJECT_HOME, name: 'Home' },
    { id: PROJECT_WORK, name: 'Work' },
    { id: LONG, name: 'Imports' },
    { id: OLD, name: 'Old', archived: true },
  ];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the run defaults that apply', () => {
  const answer: RunDefaultsAnswer = {
    account: { model: 'opus', effort: 'high' },
    projects: [
      { projectId: PROJECT_WORK, model: 'sonnet', effort: null },
      { projectId: LONG, model: null, effort: 'low' },
    ],
  };

  it.each([
    ['only the account sets them', PROJECT_HOME, { model: 'opus', effort: 'high' }],
    ['the project sets the model', PROJECT_WORK, { model: 'sonnet', effort: 'high' }],
    ['the project sets the effort', LONG, { model: 'opus', effort: 'low' }],
    ['no project is named', undefined, { model: 'opus', effort: 'high' }],
  ])('[web-738] when %s, each field takes the project before the account', (_case, id, applied) => {
    expect(resolveRunDefaults(answer, id)).toEqual(applied);
  });

  it.each([
    ['nothing is set', { account: { model: null, effort: null }, projects: [] }],
    ['nothing is loaded', undefined],
  ])('[web-738] applies nothing when %s', (_case, data) => {
    expect(resolveRunDefaults(data, PROJECT_WORK)).toEqual({ model: null, effort: null });
  });

  it('[web-739] offers the unset choice first and keeps a stored value outside the list as itself', () => {
    const values = (options: ReturnType<typeof runDefaultOptions>) =>
      options.map((option) => option.label);

    expect(values(runDefaultOptions('model', 'None', null))).toEqual([
      'None',
      'Fable',
      'Opus',
      'Sonnet',
      'Haiku',
    ]);
    expect(values(runDefaultOptions('model', 'None', 'claude-opus-5-6')).at(-1)).toBe(
      'claude-opus-5-6',
    );
    expect(values(runDefaultOptions('effort', 'None', 'max'))).toEqual([
      'None',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ]);
  });

  const shown = (options: ReturnType<typeof newTaskRunOptions>) =>
    options.map((option) => [option.value, option.label]);
  const models = [
    ['fable', 'Fable'],
    ['opus', 'Opus'],
    ['sonnet', 'Sonnet'],
    ['haiku', 'Haiku'],
  ];
  const efforts = ['low', 'medium', 'high', 'xhigh', 'max'].map((effort) => [effort, effort]);
  const none = [NONE_CHOICE, 'Claude Code default'];
  const unset = ['', 'Claude Code default'];

  it.each([
    [
      'both fields',
      { model: 'opus', effort: 'high' },
      [['', 'Default (Opus)'], ...models, none],
      [['', 'Default (high)'], ...efforts, none],
    ],
    [
      'the model only',
      { model: 'sonnet', effort: null },
      [['', 'Default (Sonnet)'], ...models, none],
      [unset, ...efforts],
    ],
    ['neither field', { model: null, effort: null }, [unset, ...models], [unset, ...efforts]],
    [
      'a full model name',
      { model: 'claude-opus-5-6', effort: null },
      [['', 'Default (claude-opus-5-6)'], ...models, none],
      [unset, ...efforts],
    ],
  ] as const)(
    '[web-751] New task names what Default writes when a default applies to %s',
    (_case, applied, model, effort) => {
      expect(shown(newTaskRunOptions('model', applied, ''))).toEqual(model);
      expect(shown(newTaskRunOptions('effort', applied, ''))).toEqual(effort);
    },
  );

  it('[web-751] keeps the chosen none listed while the defaults are not known yet', () => {
    const applied = { model: null, effort: null };

    expect(shown(newTaskRunOptions('model', applied, NONE_CHOICE)).at(-1)).toEqual(none);
  });
});

describe('Settings › Task defaults', () => {
  it('[web-740] shows the account default on its line of the Settings index', async () => {
    world.runDefaults.account = { model: 'opus', effort: 'high' };
    render('/settings');

    await waitFor(() => {
      const index = screen.getByRole('navigation', { name: 'All pages' });
      expect(within(index).getByRole('link', { name: /^Task defaults/ })).toHaveTextContent(
        'Opus · high effort',
      );
    });
  });

  it('[web-741] a pick is saved at once with only that key, marked beside its pill, with no Save button', async () => {
    const { user } = render();

    expect(await pill('Model')).toHaveTextContent('Claude Code default');
    expect(screen.getByText('Follows your account.')).toBeInTheDocument();
    await pick(user, 'Model', 'Opus');

    const row = await rowOf('Passed to Claude Code as the model of each run.');
    expect(await within(row).findByText('Saved')).toBeInTheDocument();
    expect(await pill('Model')).toHaveTextContent('Opus');
    expect(screen.queryByRole('button', { name: /save/i })).toBeNull();

    await pick(user, 'Effort', 'high');
    await pick(user, 'Model', 'Claude Code default');

    await waitFor(() =>
      expect(world.runDefaultSets).toEqual([
        { model: 'opus' },
        { effort: 'high' },
        { model: null },
      ]),
    );
  });

  it('[web-742] a save that fails puts the stored value back and says so in the card and in one toast', async () => {
    world.runDefaults.account = { model: 'opus', effort: null };
    world.failing.add('run-defaults-write');
    const { user } = render();

    expect(await pill('Model')).toHaveTextContent('Opus');
    await pick(user, 'Model', 'Haiku');

    const card = screen.getByRole('region', { name: 'New tasks and schedules' });
    expect(await within(card).findByRole('alert')).toHaveTextContent(
      /^The default could not be saved\./,
    );
    expect(await pill('Model')).toHaveTextContent('Opus');
    expect(toasts()).toHaveLength(1);
  });

  it('[web-743] lists the projects with their own values, in project order, each linked to its page', async () => {
    world.runDefaults.projects = [
      { projectId: OLD, model: 'haiku', effort: null },
      { projectId: PROJECT_WORK, model: 'sonnet', effort: 'high' },
    ];
    render();

    const list = await screen.findByRole('list', { name: 'Projects with their own' });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    const [work, old] = within(list).getAllByRole('listitem') as [HTMLElement, HTMLElement];
    expect(work).toHaveTextContent('Sonnet · high effort');
    expect(within(work).getByRole('link', { name: 'Work' })).toHaveAttribute(
      'href',
      `/settings/projects/${PROJECT_WORK}`,
    );
    expect(old).toHaveTextContent(/Old.*Archived.*Haiku/);
  });

  it('[web-743] shows no projects card when no project has a value', async () => {
    render();

    await pill('Model');
    expect(screen.queryByRole('region', { name: 'Projects with their own' })).toBeNull();
  });

  it('[web-744] says the server does not offer it, and asks for nothing', async () => {
    world.features = ['projects'];
    render();

    expect(
      await screen.findByText('This server does not offer default model and effort.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /^Model:/ })).toBeNull();
  });

  it('[web-747] offers to try again when the defaults cannot be loaded', async () => {
    world.failing.add('run-defaults');
    const { user } = render();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The task defaults could not be loaded.',
    );
    world.failing.delete('run-defaults');
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await pill('Model')).toBeInTheDocument();
  });
});

describe('Defaults for new tasks on a project page', () => {
  const projectPage = `/settings/projects/${PROJECT_WORK}`;

  it('[web-745] names the account value as the first choice, and picking it sends null', async () => {
    world.runDefaults = {
      account: { model: 'opus', effort: null },
      projects: [{ projectId: PROJECT_WORK, model: 'sonnet', effort: null }],
    };
    const { user } = render(projectPage);

    expect(await pill('Model')).toHaveTextContent('Sonnet');
    expect(await pill('Effort')).toHaveTextContent('Same as account (Claude Code default)');
    expect(screen.getByText('This project has its own.')).toBeInTheDocument();
    expect(screen.getByText('From your account.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Account defaults' })).toHaveAttribute('href', PAGE);

    await pick(user, 'Model', 'Same as account (Opus)');

    await waitFor(() =>
      expect(world.runDefaultSets).toEqual([{ projectId: PROJECT_WORK, model: null }]),
    );
    expect(await pill('Model')).toHaveTextContent('Same as account (Opus)');
  });

  it('[web-746] shows the values of an archived project as text', async () => {
    world.runDefaults.projects = [{ projectId: OLD, model: 'haiku', effort: null }];
    render(`/settings/projects/${OLD}`);

    const section = await screen.findByRole('region', { name: 'Defaults for new tasks' });
    expect(section).toHaveTextContent('An archived project takes no new tasks.');
    expect(within(section).getByText('Haiku')).toBeInTheDocument();
    expect(within(section).queryByRole('combobox')).toBeNull();
  });

  it('[web-744] has no section on a server without the feature', async () => {
    world.features = ['projects'];
    render(projectPage);

    expect(await screen.findByRole('heading', { level: 1, name: 'Work' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Defaults for new tasks' })).toBeNull();
  });
});
