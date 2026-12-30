import { screen, waitFor, within } from '@testing-library/react';
import type { DataRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toastOf } from './page-helpers.js';
import { countParts, runWhen, taskLines } from '../src/routes/automation/automation-model.js';
import {
  HISTORY_ERROR_MAX,
  LAST_ERROR_MAX,
  MAX_RUNS,
  MAX_RUN_TASKS,
  parseFeeds,
  type FeedRunView,
} from '../src/routes/automation/feed-model.js';
import { frozenClock, isoAt, minutes } from './board-world.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';
import { media } from './setup.js';
import { DIRECTORY_REPO, PROJECT_HOME, PROJECT_WORK } from './task-world.js';
import { chooseProject } from './scope.js';

const LAPTOP_CODE = '77777777-7777-4777-8777-777777777777';
const CREATED_ONE = '88888888-8888-4888-8888-888888888881';
const CREATED_TWO = '88888888-8888-4888-8888-888888888882';
const CLOSED_ONE = '88888888-8888-4888-8888-888888888883';
const GONE = '99999999-9999-4999-8999-999999999999';
const NIGHTLY = '66666666-6666-4666-8666-666666666661';
const NOTES = '66666666-6666-4666-8666-666666666662';
const INDEX = '66666666-6666-4666-8666-666666666663';
const REPORT = '66666666-6666-4666-8666-666666666664';

const counts = (listed: number, created: number, closed: number) => ({
  listed,
  created,
  requeued: 0,
  rescheduled: 0,
  closed,
  failed: 0,
});

const run = (
  minutesAgo: number,
  figures: ReturnType<typeof counts>,
  extra: Record<string, unknown> = {},
) => ({
  startedAt: isoAt(-minutes(minutesAgo + 1)),
  at: isoAt(-minutes(minutesAgo)),
  ok: true,
  error: null,
  counts: figures,
  ...extra,
});

const feed = (name: string, extra: Record<string, unknown>) => ({
  id: Buffer.from(name).toString('hex').slice(0, 16).padEnd(16, '0'),
  name,
  status: 'idle',
  paused: false,
  integration: 'tools:github',
  action: 'open-issues',
  everyMs: 600_000,
  ...extra,
});

let world: PagesWorld;
let router: DataRouter;

const location = (): string => {
  const { pathname, search } = router.state.location;
  return `${pathname}${search}`;
};

const render = (path: string) => {
  vi.stubGlobal('fetch', world.fetch);
  const view = renderApp({ path, check: world.check, clock: frozenClock });
  router = view.router;
  return view;
};

const publish = (name: string, text: string): void => {
  world.feedMachines.push({ name, text, requests: [] });
};

beforeEach(async () => {
  world = new PagesWorld({ session: 'not-required' });
  world.features = ['schedules', 'projects', 'feeds', 'directories', 'machine-presence'];
  world.onlineWithinSeconds = 270;
  world.projects = [
    { id: PROJECT_HOME, name: 'Home' },
    { id: PROJECT_WORK, name: 'Work' },
  ];
  world.machines = [
    { name: 'mac-mini', clientStatus: 'current', lastSeenAt: isoAt(-minutes(1)) },
    { name: 'laptop', clientStatus: 'current', lastSeenAt: isoAt(-minutes(180)) },
    { name: 'studio', clientStatus: 'current', lastSeenAt: isoAt(-minutes(2)) },
  ];
  world.directories = [
    { id: DIRECTORY_REPO, path: '~/workspace/rumo', machine: 'mac-mini' },
    { id: LAPTOP_CODE, path: '~/code/rumo', machine: 'laptop' },
  ];
  await world.seedSchedule({
    id: NIGHTLY,
    title: 'Nightly audit',
    machine: 'mac-mini',
    directoryId: DIRECTORY_REPO,
  });
  await world.seedSchedule({ id: NOTES, title: 'Release notes', paused: true });
  await world.seedSchedule({
    id: INDEX,
    title: 'Rebuild index',
    machine: 'laptop',
    directoryId: LAPTOP_CODE,
  });
  await world.seedSchedule({ id: REPORT, title: 'Work report', projectId: PROJECT_WORK });
  await world.seedTask({ id: CREATED_ONE, title: 'Login page crashes', status: 'todo' });
  await world.seedTask({ id: CREATED_TWO, title: 'Export fails', status: 'todo' });
  await world.seedTask({
    id: CLOSED_ONE,
    title: 'Dark mode toggle',
    status: 'done',
    overrides: { closed: true },
  });
  publish(
    'mac-mini',
    JSON.stringify({
      feeds: [
        feed('github-issues', {
          last: run(4, counts(14, 2, 1), {
            tasks: [
              { id: CREATED_ONE, outcome: 'created' },
              { id: CREATED_TWO, outcome: 'created' },
              { id: CLOSED_ONE, outcome: 'closed' },
              { id: GONE, outcome: 'requeued' },
            ],
          }),
          history: [run(14, counts(13, 0, 0)), run(24, counts(13, 1, 0))],
        }),
        feed('sentry-errors', {
          last: run(62, counts(0, 0, 0), { ok: false, error: '401 Unauthorized: token expired' }),
          history: [run(122, counts(3, 1, 0))],
        }),
        feed('docs-links', { last: null, history: [] }),
      ],
    }),
  );
  publish(
    'laptop',
    JSON.stringify({ feeds: [feed('linear-inbox', { last: run(180, counts(5, 0, 0)) })] }),
  );
  publish('old-box', 'not a document');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const list = async (name: string): Promise<HTMLElement> => screen.findByRole('list', { name });

const openFeed = async (user: ReturnType<typeof render>['user'], name: string) => {
  await user.click(await screen.findByRole('button', { name: `Show runs of ${name}` }));
  return screen.findByRole('region', { name: `Runs of ${name}` });
};

const chooseMachine = async (user: ReturnType<typeof render>['user'], name: string | RegExp) => {
  await user.click(await screen.findByRole('combobox', { name: 'Machine' }));
  await user.click(await screen.findByRole('option', { name }));
};

describe('Automation machine filter', () => {
  it('[web-115] with a machine in the URL, schedules show pinned then any-machine', async () => {
    render('/automation?machine=mac-mini');

    expect(await screen.findByRole('combobox', { name: 'Machine' })).toHaveValue('mac-mini');
    expect(
      within(await list('Pinned to mac-mini'))
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual([expect.stringContaining('Nightly audit')]);
    expect(within(await list('Any machine')).getByText('Release notes')).toBeInTheDocument();
    expect(screen.queryByText('Rebuild index')).not.toBeInTheDocument();
    expect(await screen.findByText('3')).toHaveClass('rumo-auto-count');
  });

  it('[web-115] with a machine in the URL, feeds show that machine only', async () => {
    render('/automation?view=feeds&machine=mac-mini');

    expect(await screen.findByText('github-issues')).toBeInTheDocument();
    expect(screen.queryByText('linear-inbox')).not.toBeInTheDocument();
    expect(screen.getByText('3 on mac-mini')).toBeInTheDocument();
  });

  it('[web-115] choosing a machine and All machines rewrites the URL and keeps other parameters', async () => {
    const { user } = render('/automation?view=feeds&from=link');
    await screen.findByText('github-issues');

    await chooseMachine(user, /^laptop/);
    await waitFor(() => expect(location()).toBe('/automation?view=feeds&from=link&machine=laptop'));
    expect(await screen.findByText('linear-inbox')).toBeInTheDocument();
    expect(screen.queryByText('github-issues')).not.toBeInTheDocument();

    await chooseMachine(user, 'All machines');
    await waitFor(() => expect(location()).toBe('/automation?view=feeds&from=link'));
    expect(await screen.findByText('github-issues')).toBeInTheDocument();
  });

  it('[web-115] schedules follow the header project', async () => {
    const { user } = render('/automation');
    expect(await screen.findByText('Work report')).toBeInTheDocument();

    await chooseProject(user, 'Work');

    await waitFor(() => expect(screen.queryByText('Nightly audit')).not.toBeInTheDocument());
    expect(await screen.findByText('Work report')).toBeInTheDocument();
    expect(await screen.findByText('1 in Work')).toBeInTheDocument();
  });

  it('[web-115] feeds ignore the header project and say so', async () => {
    const { user } = render('/automation?view=feeds');
    expect(await screen.findByText('github-issues')).toBeInTheDocument();
    expect(screen.queryByText('Feeds are not filtered by project.')).not.toBeInTheDocument();

    await chooseProject(user, 'Work');

    expect(await screen.findByText('Feeds are not filtered by project.')).toBeInTheDocument();
    expect(screen.getByText('github-issues')).toBeInTheDocument();
    expect(screen.getByText('4 on 2 machines')).toBeInTheDocument();
  });

  it('[web-115] a machine with nothing pinned gets a note about schedules only, which clears the filter', async () => {
    const { user } = render('/automation?machine=studio');

    expect(
      await screen.findByRole('heading', { name: 'Nothing is pinned to studio' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Pin a schedule to it with Runs on\./)).toHaveTextContent(
      /^Pin a schedule to it with Runs on\. Schedules that run on any machine are below: studio may take them\.$/,
    );
    expect(screen.queryByText(/feeds add/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Schedules' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show all machines' }));
    await waitFor(() => expect(location()).toBe('/automation'));
    expect(await screen.findByText('Nightly audit')).toBeInTheDocument();
  });

  it('[web-639] a revoked machine has a card after the others, only while every machine shows', async () => {
    world.machines = [
      { name: 'old-laptop', clientStatus: 'unknown', revokedAt: isoAt(-minutes(60)) },
      ...world.machines,
    ];
    const { user } = render('/automation?view=feeds');

    const card = await screen.findByRole('region', { name: 'old-laptop' });
    expect(card).toHaveTextContent(
      /^old-laptopRevoked .*Never seenThe feeds of this machine cannot be read here\.$/,
    );
    expect(within(card).getByRole('link', { name: 'old-laptop' })).toHaveAttribute(
      'href',
      '/settings/machines/old-laptop',
    );
    expect(card.parentElement?.lastElementChild).toBe(card);

    await user.click(screen.getByRole('combobox', { name: 'Machine' }));
    expect(screen.queryByRole('option', { name: /old-laptop/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: /laptop/ }));
    await waitFor(() => expect(card).not.toBeInTheDocument());
  });

  it('[web-115] a machine with no feeds gets a note about feeds only, which clears the filter', async () => {
    const { user } = render('/automation?view=feeds&machine=studio');

    const title = await screen.findByRole('heading', { name: 'studio has no feeds' });
    const note = title.parentElement as HTMLElement;
    expect(note).toHaveTextContent('Set up a feed on it with rumo feeds add <name> <file>.');
    expect(note).not.toHaveTextContent(/schedule/i);
    expect(screen.queryByText('No machine publishes feeds.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show all machines' }));
    await waitFor(() => expect(location()).toBe('/automation?view=feeds'));
    expect(await screen.findByText('github-issues')).toBeInTheDocument();
  });

  it('[web-067] /schedules lands on /automation and keeps its query', async () => {
    render('/schedules?machine=laptop');

    await waitFor(() => expect(location()).toBe('/automation?machine=laptop'));
    expect(await screen.findByRole('heading', { name: 'Automation', level: 1 })).toBeVisible();
  });
});

describe('Automation views', () => {
  const radio = (name: string): HTMLElement =>
    within(screen.getByRole('radiogroup', { name: 'Automation' })).getByRole('radio', { name });

  it.each([
    ['/automation', '/automation', 'Schedules', ''],
    ['/automation?machine=laptop', '/automation?machine=laptop', 'Schedules', 'laptop'],
    ['/automation?view=feeds', '/automation?view=feeds', 'Feeds', ''],
    [
      '/automation?view=feeds&machine=laptop',
      '/automation?view=feeds&machine=laptop',
      'Feeds',
      'laptop',
    ],
    ['/automation?view=nonsense', '/automation?view=nonsense', 'Schedules', ''],
    ['/schedules', '/automation', 'Schedules', ''],
    ['/schedules?machine=laptop', '/automation?machine=laptop', 'Schedules', 'laptop'],
    ['/settings/feeds', '/automation?view=feeds', 'Feeds', ''],
    ['/settings/feeds?machine=laptop', '/automation?machine=laptop&view=feeds', 'Feeds', 'laptop'],
    [
      '/settings?tab=feeds&machine=laptop',
      '/automation?machine=laptop&view=feeds',
      'Feeds',
      'laptop',
    ],
  ])('[web-574] %s opens %s on the %s view', async (from, to, view, machine) => {
    render(from);

    const content =
      view === 'Schedules'
        ? machine === ''
          ? 'Nightly audit'
          : 'Rebuild index'
        : machine === ''
          ? 'github-issues'
          : 'linear-inbox';
    expect(await screen.findByText(content)).toBeInTheDocument();
    expect(location()).toBe(to);
    expect(radio(view)).toBeChecked();
    expect(screen.getAllByRole('heading', { level: 2, name: /^(Schedules|Feeds)$/ })).toHaveLength(
      1,
    );
    expect(screen.getByRole('combobox', { name: 'Machine' })).toHaveValue(
      machine === '' ? 'All machines' : machine,
    );
  });

  it('[web-574] choosing a view keeps the other parameters and adds a history entry, and the address survives a reload', async () => {
    const first = render('/automation?machine=mac-mini&from=link');
    await screen.findByText('Nightly audit');

    await first.user.click(radio('Feeds'));
    await waitFor(() =>
      expect(location()).toBe('/automation?machine=mac-mini&from=link&view=feeds'),
    );
    expect(await screen.findByText('github-issues')).toBeInTheDocument();
    await chooseMachine(first.user, /^laptop/);
    await waitFor(() => expect(location()).toBe('/automation?machine=laptop&from=link&view=feeds'));
    await router.navigate(-1);
    await waitFor(() => expect(location()).toBe('/automation?machine=mac-mini&from=link'));
    expect(await screen.findByText('Nightly audit')).toBeInTheDocument();
    await router.navigate(1);
    await waitFor(() => expect(location()).toBe('/automation?machine=laptop&from=link&view=feeds'));
    expect(await screen.findByText('linear-inbox')).toBeInTheDocument();
    await first.user.click(radio('Schedules'));
    await waitFor(() => expect(location()).toBe('/automation?machine=laptop&from=link'));
    await first.user.click(radio('Feeds'));
    const kept = location();
    first.unmount();

    render(kept);
    expect(await screen.findByText('linear-inbox')).toBeInTheDocument();
    expect(radio('Feeds')).toBeChecked();
  });
});

describe('Automation empty states', () => {
  it('[web-115] a failed refresh of the feeds shows the error, never the note that a machine has none', async () => {
    render('/automation?view=feeds&machine=studio');
    await screen.findByRole('heading', { name: 'studio has no feeds' });

    world.failing.add('feeds-list');

    expect(
      await screen.findByText('The feeds could not be loaded.', {}, { timeout: 8_000 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'studio has no feeds' })).not.toBeInTheDocument();
  }, 20_000);
});

describe('Automation schedule empty sentences', () => {
  it('[web-115] names the project that has no schedules, and says nothing under the note of a machine', async () => {
    world.schedules = world.schedules.filter((schedule) => schedule.projectId !== PROJECT_WORK);
    const { user } = render('/automation');
    await screen.findByText('Nightly audit');
    await chooseProject(user, 'Work');
    expect(await screen.findByText(/^No schedules in Work\./)).toBeInTheDocument();
    expect(screen.queryByText('There are no schedules.')).not.toBeInTheDocument();
  });
});

describe('Automation schedules', () => {
  it('[web-067] a row ends with its machine, offline in words, then Delete, Edit and Pause or Resume', async () => {
    render('/automation');

    const audit = within((await screen.findByText('Nightly audit')).closest('li') as HTMLElement);
    expect(audit.getByText('mac-mini')).toBeInTheDocument();
    expect(audit.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Delete',
      'Edit',
      'Pause',
    ]);
    for (const name of ['Delete Nightly audit', 'Edit Nightly audit', 'Pause Nightly audit'])
      expect(audit.getByRole('button', { name })).toBeInTheDocument();
    const notes = within((await screen.findByText('Release notes')).closest('li') as HTMLElement);
    expect(notes.getByText('Any machine')).toBeInTheDocument();
    expect(notes.getByRole('button', { name: /^Resume / })).toBeInTheDocument();
    const index = within((await screen.findByText('Rebuild index')).closest('li') as HTMLElement);
    expect(index.getByText('laptop offline')).toBeInTheDocument();
  });

  it('[web-695] a row says stopped for a stopped machine that was seen just now', async () => {
    world.features = [...world.features, 'stopped-workers'];
    world.stoppedWorkers = [{ name: 'mac-mini', reason: 'crash', since: isoAt(0) }];
    render('/automation');

    const audit = within((await screen.findByText('Nightly audit')).closest('li') as HTMLElement);
    expect(await audit.findByText('mac-mini stopped')).toBeInTheDocument();
  });

  it('[web-067] a pinned schedule shows its directory path in the row', async () => {
    render('/automation');

    const audit = within((await screen.findByText('Nightly audit')).closest('li') as HTMLElement);
    expect(await audit.findByText('~/workspace/rumo')).toBeInTheDocument();
  });

  it('[web-067] a schedule pinned to a directory no machine lists still shows its machine when edited', async () => {
    await world.seedSchedule({
      id: '66666666-6666-4666-8666-666666666665',
      title: 'Orphaned sync',
      machine: 'laptop',
      directoryId: GONE,
    });
    const { user } = render('/automation');

    const row = within((await screen.findByText('Orphaned sync')).closest('li') as HTMLElement);
    await user.click(row.getByRole('button', { name: /^Edit / }));

    expect(
      await screen.findByRole('combobox', { name: /^Runs on: laptop a directory outside/ }),
    ).toBeInTheDocument();
  });

  it('[web-067] New schedule opens New task with Repeating chosen', async () => {
    const { user } = render('/automation');

    await waitFor(() => expect(screen.getByRole('button', { name: 'New schedule' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'New schedule' }));

    expect(await screen.findByRole('radio', { name: 'Repeating' })).toBeChecked();
  });
});

describe('Automation feeds', () => {
  it('[web-116] a feed row opens its runs from the name, by pointer and by keyboard, and several stay open', async () => {
    const { user } = render('/automation?view=feeds');
    const toggle = await screen.findByRole('button', { name: 'Show runs of github-issues' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await user.click(toggle);
    const region = await screen.findByRole('region', { name: 'Runs of github-issues' });
    expect(screen.getByRole('button', { name: 'Hide runs of github-issues' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(region.textContent).toMatch(/14\s*listed\s*·\s*2\s*created\s*·\s*1\s*closed/);
    expect(within(region).getAllByText('OK')).toHaveLength(3);

    const second = screen.getByRole('button', { name: 'Show runs of sentry-errors' });
    second.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('region', { name: 'Runs of sentry-errors' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'Runs of github-issues' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Hide runs of github-issues' }));
    expect(screen.queryByRole('region', { name: 'Runs of github-issues' })).not.toBeInTheDocument();
  });

  it('[web-116] the newest run links the tasks it touched, closed ones included, and a missing task shows its id', async () => {
    const { user } = render('/automation?view=feeds');
    const region = within(await openFeed(user, 'github-issues'));

    expect(await region.findByRole('link', { name: 'Login page crashes' })).toHaveAttribute(
      'href',
      `/tasks/${CREATED_ONE}`,
    );
    expect(region.getByRole('link', { name: 'Export fails' })).toBeInTheDocument();
    expect(region.getByRole('link', { name: 'Dark mode toggle' })).toHaveAttribute(
      'href',
      `/tasks/${CLOSED_ONE}`,
    );
    await waitFor(() => expect(region.getByText('99999999')).toBeInTheDocument());
    expect(region.getByText('99999999').closest('a')).toBeNull();
    expect(region.getAllByText('Created')).toHaveLength(1);
    expect(
      region.getByText(
        'Task links are kept for the newest run only; earlier runs show their counts.',
      ),
    ).toBeInTheDocument();
  });

  it('[web-116] Run now keeps focus while its request is pending and the row says so in a status', async () => {
    const { user } = render('/automation?view=feeds');
    const row = within((await screen.findByText('github-issues')).closest('li') as HTMLElement);
    const run = row.getByRole('button', { name: 'Run now github-issues' });
    expect(row.getByRole('button', { name: 'Pause github-issues' })).toBeInTheDocument();

    run.focus();
    await user.keyboard('{Enter}');

    await waitFor(() => expect(world.feedRequests).toHaveLength(1));
    await waitFor(() => expect(row.getByRole('status')).toHaveTextContent('Request sent'));
    expect(row.getByRole('button', { name: /^Run now / })).toHaveAttribute('aria-disabled', 'true');
    expect(row.getByRole('button', { name: /^Run now / })).toHaveFocus();
    await user.click(row.getByRole('button', { name: /^Run now / }));
    expect(world.feedRequests).toHaveLength(1);
  });

  it('[web-133] on a phone a feed row offers the same two buttons', async () => {
    media.phone = true;
    const { user } = render('/automation?view=feeds');
    const row = within((await screen.findByText('github-issues')).closest('li') as HTMLElement);

    expect(row.getByRole('button', { name: 'Run now github-issues' })).toBeInTheDocument();
    await user.click(row.getByRole('button', { name: 'Pause github-issues' }));

    await waitFor(() => expect(world.feedRequests).toHaveLength(1));
    await waitFor(() => expect(row.getByRole('status')).toHaveTextContent('Request sent'));
  });

  it('[web-232] a feeds list that could not be loaded shows a danger notice with Try again, which loads it', async () => {
    world.failing.add('feeds-list');
    const { user } = render('/automation?view=feeds');

    const sentence = await screen.findByText('The feeds could not be loaded.');
    expect(sentence.closest('[data-tone]')).toHaveAttribute('data-tone', 'danger');
    world.failing.delete('feeds-list');
    await user.click(
      within(sentence.closest('[data-tone]') as HTMLElement).getByRole('button', {
        name: 'Try again',
      }),
    );

    expect(await screen.findByText('github-issues')).toBeInTheDocument();
    expect(screen.queryByText('The feeds could not be loaded.')).not.toBeInTheDocument();
  });

  it.each([
    [
      'the server refuses it',
      { status: 409, code: 'conflict' } as const,
      'Pause could not be sent. The server refused it in its current state.',
    ],
    [
      'the connection is cut',
      'connection-lost' as const,
      'Pause could not be sent. The connection to the server was lost.',
    ],
    [
      'the machine is gone',
      { status: 404, code: 'not-found' } as const,
      'Pause could not be sent. This machine is no longer on this server.',
    ],
  ])(
    '[web-346] a feed request that fails because %s says what failed and why on its row and in a brief toast',
    async (_case, failure, sentence) => {
      world.feedRequestFailure = failure;
      const { user } = render('/automation?view=feeds');
      const row = within((await screen.findByText('github-issues')).closest('li') as HTMLElement);

      await user.click(row.getByRole('button', { name: /^Pause / }));

      expect(await row.findByRole('alert')).toHaveTextContent(sentence);
      expect(screen.getAllByRole('alert')).toHaveLength(2);
      expect(toastOf()).toHaveTextContent(sentence);
    },
  );

  it('[web-345] a refused Delete of a schedule another one runs after says to delete those first, in the dialog and in the toast', async () => {
    const after = { scheduleId: NIGHTLY, delayMs: 60_000 };
    Object.assign(world.schedules.find((schedule) => schedule.id === REPORT) ?? {}, {
      after,
      everyMs: null,
    });
    world.failing.add('schedule-remove');
    const { user } = render('/automation');
    const sentence =
      'The schedule could not be deleted. Other schedules run after this one: delete those first.';

    await user.click(
      within((await screen.findByText('Nightly audit')).closest('li') as HTMLElement).getByRole(
        'button',
        { name: /^Delete / },
      ),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(sentence);
    expect(toastOf()).toHaveTextContent(sentence);
  });

  it('[web-345] a refused Delete of a schedule nothing runs after keeps the kind sentence', async () => {
    Object.assign(world.schedules.find((schedule) => schedule.id === REPORT) ?? {}, {
      after: { scheduleId: NIGHTLY, delayMs: 60_000 },
      everyMs: null,
    });
    world.failing.add('schedule-remove');
    const { user } = render('/automation');

    await user.click(
      within((await screen.findByText('Release notes')).closest('li') as HTMLElement).getByRole(
        'button',
        { name: /^Delete / },
      ),
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The schedule could not be deleted. The server refused it in its current state.',
    );
  });

  it('[web-116] a failed run shows its error and the row says when it failed', async () => {
    const { user } = render('/automation?view=feeds');
    const row = within((await screen.findByText('sentry-errors')).closest('li') as HTMLElement);
    expect(row.getByText(/^Last run 1 h ago,/)).toHaveTextContent('Last run 1 h ago, failed');

    await user.click(row.getByRole('button', { name: 'Show runs of sentry-errors' }));

    const region = within(await row.findByRole('region', { name: 'Runs of sentry-errors' }));
    expect(region.getByText('Failed')).toBeInTheDocument();
    expect(region.getByText('401 Unauthorized: token expired')).toBeInTheDocument();
    expect(region.getByText(/^Renew the token in /)).toBeInTheDocument();
  });

  it('[web-116] an invalid run reads apart from a failed one', async () => {
    world.feedMachines = [];
    publish(
      'studio',
      JSON.stringify({
        feeds: [
          feed('linear-assigned', {
            last: run(5, counts(0, 0, 0), {
              ok: false,
              invalid: true,
              error: 'The feed config has no team key.',
            }),
            history: [],
          }),
        ],
      }),
    );
    const { user } = render('/automation?view=feeds');
    const row = within((await screen.findByText('linear-assigned')).closest('li') as HTMLElement);
    expect(row.getByText(/^Last run 6 min ago,/)).toHaveTextContent('Last run 6 min ago, invalid');

    await user.click(row.getByRole('button', { name: 'Show runs of linear-assigned' }));

    const region = within(await row.findByRole('region', { name: 'Runs of linear-assigned' }));
    expect(region.getByText('Invalid')).toBeInTheDocument();
    expect(region.queryByText(/^Renew the token/)).not.toBeInTheDocument();
  });

  it('[web-116] a machine the server refuses says why beside its inert feed buttons', async () => {
    world.machines = world.machines.map((machine) =>
      machine.name === 'mac-mini' ? { ...machine, clientStatus: 'incompatible' } : machine,
    );
    const { user } = render('/automation?view=feeds');
    const row = within((await screen.findByText('github-issues')).closest('li') as HTMLElement);
    const pause = row.getByRole('button', { name: 'Pause github-issues' });

    await waitFor(() => expect(pause).toHaveAttribute('aria-disabled', 'true'));
    expect(pause).toHaveAccessibleDescription(/mac-mini/);
    await user.click(pause);
    expect(world.feedRequests).toHaveLength(0);
  });

  it('[web-116] a machine on an older CLI shows its last run and says history needs a newer CLI', async () => {
    const { user } = render('/automation?view=feeds');
    const region = within(await openFeed(user, 'linear-inbox'));

    expect(region.getAllByRole('listitem')).toHaveLength(1);
    expect(region.getByText('History needs a newer CLI on laptop.')).toBeInTheDocument();
  });

  it('[web-116] a feed that never ran says when it first runs', async () => {
    const { user } = render('/automation?view=feeds');
    const row = within((await screen.findByText('docs-links')).closest('li') as HTMLElement);
    expect(row.getByText('Never run')).toBeInTheDocument();

    await user.click(row.getByRole('button', { name: 'Show runs of docs-links' }));

    expect(
      await row.findByText(
        "No run yet. It first runs at mac-mini's next check, or now with Run now.",
      ),
    ).toBeInTheDocument();
  });

  it('[web-116] a machine whose feeds cannot be read says so and lists no rows', async () => {
    render('/automation?view=feeds');

    const group = within(await screen.findByRole('region', { name: 'old-box' }));
    expect(group.getByText('The feeds of this machine cannot be read here.')).toBeInTheDocument();
    expect(group.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('feed history parsing', () => {
  const entry = (extra: Record<string, unknown>): string =>
    JSON.stringify({ feeds: [{ id: 'f', name: 'f', ...extra }] });
  const base = {
    at: isoAt(0),
    ok: true,
    error: null,
    counts: counts(1, 0, 0),
  };

  it('[web-116] keeps ten runs, the newest first, with errors and task lists cut to their bounds', () => {
    const long = 'e'.repeat(500);
    const tasks = Array.from({ length: 30 }, (_, index) => ({
      id: `task-${index}`,
      outcome: 'created',
    }));
    const [parsed] =
      parseFeeds(
        entry({
          last: { ...base, ok: false, error: long, tasks },
          history: Array.from({ length: 12 }, () => ({ ...base, ok: false, error: long, tasks })),
        }),
      ) ?? [];

    expect(parsed?.runs).toHaveLength(MAX_RUNS);
    expect(parsed?.runs[0]?.error).toHaveLength(LAST_ERROR_MAX);
    expect(parsed?.runs[0]?.tasks).toHaveLength(MAX_RUN_TASKS);
    expect(parsed?.runs[1]?.error).toHaveLength(HISTORY_ERROR_MAX);
    expect(parsed?.runs[1]?.tasks).toEqual([]);
    expect(parsed?.history).toBe('available');
  });

  it('[web-116] drops a run that fails validation and keeps the feed', () => {
    const [parsed] =
      parseFeeds(
        entry({
          last: { ...base, ok: 'yes' },
          history: [{ ...base, at: 'not a time' }, { ...base, counts: null }, base],
        }),
      ) ?? [];

    expect(parsed?.runs).toHaveLength(1);
  });

  it('[web-116] reads a document with no history as unavailable and an empty history as no run yet', () => {
    const [older] = parseFeeds(entry({ last: base })) ?? [];
    const [fresh] = parseFeeds(entry({ last: null, history: [] })) ?? [];

    expect(older?.history).toBe('unavailable');
    expect(older?.runs).toHaveLength(1);
    expect(fresh?.history).toBe('available');
    expect(fresh?.runs).toEqual([]);
  });

  it('[web-116] tells a document that is not JSON or has no feeds list from one with no feeds', () => {
    expect(parseFeeds('nope')).toBeNull();
    expect(parseFeeds(JSON.stringify({ other: [] }))).toBeNull();
    expect(parseFeeds(JSON.stringify({ feeds: [] }))).toEqual([]);
  });
});

describe('feed run presentation', () => {
  const view = (counts: FeedRunView['counts']): FeedRunView => ({
    startedAt: null,
    at: isoAt(0),
    ok: true,
    invalid: false,
    error: null,
    counts,
    tasks: [],
  });

  it('[web-116] names the day as Today, Yesterday or the date, with the time', () => {
    const now = new Date(2026, 10, 25, 12, 0).getTime();
    const at = (day: number, hour: number, minute: number): FeedRunView => ({
      ...view(counts(0, 0, 0)),
      at: new Date(2026, 10, day, hour, minute).toISOString(),
    });

    expect(runWhen(at(25, 9, 10), now).absolute).toBe('Today 09:10');
    expect(runWhen(at(24, 18, 0), now).absolute).toBe('Yesterday 18:00');
    expect(runWhen(at(20, 8, 5), now).absolute).toBe('20 Nov 08:05');
  });

  it('[web-116] counts listed, created and closed always and the rest only when not zero', () => {
    expect(countParts(view(counts(3, 1, 0))).map((part) => part.label)).toEqual([
      'listed',
      'created',
      'closed',
    ]);
    expect(
      countParts(view({ ...counts(3, 1, 0), requeued: 2, failed: 1 })).map((part) => part.label),
    ).toEqual(['listed', 'created', 'closed', 'requeued', 'failed']);
  });

  it('[web-116] groups touched tasks under created, closed, requeued and rescheduled', () => {
    expect(
      taskLines([
        { id: 'a', outcome: 'closed' },
        { id: 'b', outcome: 'created' },
        { id: 'c', outcome: 'created' },
      ]),
    ).toEqual([
      { outcome: 'created', label: 'Created', ids: ['b', 'c'] },
      { outcome: 'closed', label: 'Closed', ids: ['a'] },
    ]);
  });
});

describe('what a schedule row shows', () => {
  const change = (id: string, fields: object): void => {
    Object.assign(world.schedules.find((schedule) => schedule.id === id) ?? {}, fields);
  };
  const row = async (title: string): Promise<HTMLElement> =>
    (await screen.findByText(title, { selector: '.rumo-auto-name' })).closest('li') as HTMLElement;

  it('[web-576] names the project of each schedule only when no project is chosen', async () => {
    const { user } = render('/automation');
    const report = await row('Work report');
    await waitFor(() => expect(within(report).getByText('Work')).toBeInTheDocument());

    await chooseProject(user, 'Work');

    await waitFor(() => expect(screen.queryByText('Nightly audit')).not.toBeInTheDocument());
    expect(within(await row('Work report')).queryByText('Work')).not.toBeInTheDocument();
  });

  it.each([
    ['runs left', { remaining: 3 }, ['3 runs left']],
    ['one run left', { remaining: 1 }, ['1 run left']],
    ['no runs left', { remaining: 0 }, ['No runs left']],
    ['an end date', { until: '2027-01-31T12:00:00.000Z' }, ['Until 31 Jan 2027']],
    [
      'both',
      { remaining: 2, until: '2027-01-31T12:00:00.000Z' },
      ['2 runs left', 'Until 31 Jan 2027'],
    ],
    ['neither', {}, []],
  ])('[web-576] shows %s under the rule', async (_case, fields, expected) => {
    change(NIGHTLY, fields);
    render('/automation');

    const nightly = await row('Nightly audit');
    expect([...nightly.querySelectorAll('.rumo-auto-end')].map((end) => end.textContent)).toEqual(
      expected,
    );
  });

  it.each([
    ['a delay', NIGHTLY, 1_800_000, '30 min after Nightly audit'],
    ['no delay', NIGHTLY, 0, 'After Nightly audit'],
    ['a schedule not in the list', 'gone', 1_800_000, 'After another schedule'],
  ])('[web-576] names the followed schedule with %s', async (_case, scheduleId, delayMs, text) => {
    change(NOTES, { everyMs: null, after: { scheduleId, delayMs } });
    render('/automation');

    expect(within(await row('Release notes')).getByText(text)).toBeInTheDocument();
  });

  it('[web-576] does not name a followed schedule whose title cannot be read', async () => {
    change(NOTES, { everyMs: null, after: { scheduleId: NIGHTLY, delayMs: 0 } });
    change(NIGHTLY, { title: world.schedules.find((entry) => entry.id === NOTES)?.title });
    render('/automation');

    expect(
      within(await row('Release notes')).getByText('After another schedule'),
    ).toBeInTheDocument();
  });

  it('[web-576] an ended schedule is dimmed and says why Edit and Pause do nothing', async () => {
    change(NIGHTLY, { ended: true, remaining: 0 });
    const { user } = render('/automation');
    const nightly = await row('Nightly audit');

    expect(nightly).toHaveAttribute('data-dim');
    const edit = within(nightly).getByRole('button', { name: 'Edit Nightly audit' });
    expect(edit).toHaveAttribute('aria-disabled', 'true');
    expect(edit).toHaveAccessibleDescription('This schedule has ended');
    await user.click(edit);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await row('Work report')).not.toHaveAttribute('data-dim');
  });

  it('[web-576] a row shows its newest three tasks and links to the rest', async () => {
    for (const id of ['n1', 'n2', 'n3', 'n4']) {
      await world.seed({ id, title: `Audit ${id}`, overrides: { scheduleId: NIGHTLY } });
    }
    render('/automation');

    const tasks = within(await screen.findByRole('list', { name: 'Tasks of Nightly audit' }));
    expect(tasks.getAllByRole('listitem')).toHaveLength(4);
    expect(tasks.getByRole('link', { name: '1 more' })).toHaveAttribute(
      'href',
      `/automation?schedule=${NIGHTLY}`,
    );
  });

  it('[web-576] an opened schedule shows its limit, model, effort and auto-done', async () => {
    change(NIGHTLY, { maxConcurrent: 2, model: 'my-model', effort: 'low', autoDone: true });
    const { user } = render('/automation');

    await user.click(await screen.findByRole('link', { name: 'Nightly audit' }));

    expect(await screen.findByRole('heading', { name: 'Max at once: 2' })).toBeInTheDocument();
    const facts = within(screen.getByRole('region', { name: 'Settings' }));
    const shown = facts
      .getAllByRole('term')
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    expect(shown).toEqual([
      ['Priority', 'Normal'],
      ['Model', 'my-model'],
      ['Effort', 'low'],
      ['Auto-done', 'On'],
    ]);
  });

  it('[web-755] an opened schedule reads an empty model and effort as Claude Code’s own', async () => {
    change(NIGHTLY, { model: null, effort: null });
    const { user } = render('/automation');

    await user.click(await screen.findByRole('link', { name: 'Nightly audit' }));

    const facts = within(await screen.findByRole('region', { name: 'Settings' }));
    for (const term of ['Model', 'Effort']) {
      expect(facts.getByText(term).nextElementSibling).toHaveTextContent('Claude Code default');
    }
  });

  it('[web-576] an opened schedule names the schedule that follows it', async () => {
    change(NOTES, { everyMs: null, after: { scheduleId: NIGHTLY, delayMs: 1_800_000 } });
    render(`/automation?schedule=${NIGHTLY}`);

    expect(
      await screen.findByRole('heading', { name: 'Release notes runs 30 min after this' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Release notes' })).toHaveAttribute(
      'href',
      `/automation?schedule=${NOTES}`,
    );
  });

  it('[web-576] a feed machine links to its page and says when its CLI is incompatible', async () => {
    world.machines = world.machines.map((machine) =>
      machine.name === 'laptop' ? { ...machine, clientStatus: 'incompatible' } : machine,
    );
    render('/automation?view=feeds');

    const laptop = within(await screen.findByRole('region', { name: 'laptop' }));
    expect(await laptop.findByRole('link', { name: 'laptop' })).toHaveAttribute(
      'href',
      '/settings/machines/laptop',
    );
    expect(laptop.getByText('CLI incompatible')).toBeInTheDocument();
    const mini = within(screen.getByRole('region', { name: 'mac-mini' }));
    expect(mini.queryByText('CLI incompatible')).not.toBeInTheDocument();
  });
});
