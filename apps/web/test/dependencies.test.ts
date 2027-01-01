import {
  getClientTaskRoute,
  startAnywayClientTaskRoute,
  type TaskStatus,
  type UiTaskListItem,
} from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { listRequest } from '../src/tasks/task-list.js';
import { resolveBlockers, type BoardCard } from '../src/tasks/card-model.js';
import { OWNER_KEYS, frozenClock, isoAt, minutes } from './board-world.js';
import { inPlace, toastOf } from './page-helpers.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import { chooseEpic, chooseProject } from './scope.js';

const EPIC_LAUNCH = '55555555-5555-4555-8555-555555555551';
const EPIC_CLEANUP = '55555555-5555-4555-8555-555555555552';

let world: ProjectsWorld;

const inAlpha = (epicId: string | null) => ({ projectId: PROJECT_ALPHA, epicId });

const render = (path: string) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

beforeEach(async () => {
  world = new ProjectsWorld({ session: 'not-required' });
  world.features = ['projects', 'epics', 'dependencies', 'proposal-seen'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  world.epicRows = [
    { id: EPIC_LAUNCH, projectId: PROJECT_ALPHA, name: 'Launch', icon: null, closed: false },
    { id: EPIC_CLEANUP, projectId: PROJECT_ALPHA, name: 'Cleanup', icon: null, closed: false },
  ];
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const card = (id: string, status: TaskStatus, waitsFor?: readonly string[]): BoardCard =>
  ({
    task: { id, status, ...(waitsFor === undefined ? {} : { waitsFor }) },
    title: `Title of ${id}`,
    blockers: [],
  }) as unknown as BoardCard;

describe('what the browser asks for', () => {
  it('[web-143] adds withWaitsFor to the list request only when the server lists dependencies', () => {
    expect(listRequest(['dependencies'])).toMatchObject({ withWaitsFor: 'true' });
    expect(listRequest(['epics', 'projects'])).not.toHaveProperty('withWaitsFor');
    expect(listRequest([])).toEqual({});
  });

  it('[web-143] sends no new key and shows no mark against a server without dependencies', async () => {
    world.features = ['projects', 'epics'];
    await world.seed({ id: 'b', title: 'The blocker', status: 'todo' });
    await world.seed({ id: 't', title: 'The waiting one', status: 'todo' });
    world.dependencies.set('t', ['b']);
    render('/');

    expect(await screen.findByText('The waiting one')).toBeInTheDocument();
    expect(world.listQueries.some((query) => query.includes('withWaitsFor'))).toBe(false);
    expect(screen.queryByText(/^Waits for/)).not.toBeInTheDocument();
    expect(screen.queryByText('waits')).not.toBeInTheDocument();
  });
});

describe('the blocker lookup', () => {
  it('[web-143] names each unmet task from the whole loaded list, in the server order, and leaves an absent one without a title', () => {
    const cards = [
      card('a', 'todo'),
      card('b', 'running'),
      card('t', 'todo', ['b', 'gone', 'a']),
      card('free', 'todo', []),
      card('plain', 'todo'),
    ];
    const resolved = resolveBlockers(cards);
    const of = (id: string) => resolved.find((one) => one.task.id === id)?.blockers;
    expect(of('t')).toEqual([
      { id: 'b', title: 'Title of b', status: 'running' },
      { id: 'gone', title: null, status: null },
      { id: 'a', title: 'Title of a', status: 'todo' },
    ]);
    expect(of('free')).toEqual([]);
    expect(of('plain')).toEqual([]);
  });
});

describe('the mark on the board', () => {
  beforeEach(async () => {
    await world.seed({
      id: 'c1',
      title: 'Cleanup chore',
      status: 'todo',
      overrides: inAlpha(EPIC_CLEANUP),
    });
    await world.seed({
      id: 'x1',
      title: 'Abandoned work',
      status: 'needs-me',
      overrides: { ...inAlpha(EPIC_CLEANUP), closed: true },
    });
    await world.seed({
      id: 'l1',
      title: 'Launch waits for another epic',
      status: 'todo',
      overrides: inAlpha(EPIC_LAUNCH),
    });
    await world.seed({
      id: 'l2',
      title: 'Launch waits for a closed task',
      status: 'todo',
      overrides: inAlpha(EPIC_LAUNCH),
    });
    await world.seed({
      id: 'l3',
      title: 'Launch runs freely',
      status: 'todo',
      overrides: inAlpha(EPIC_LAUNCH),
    });
    await world.seed({
      id: 'l4',
      title: 'Launch parked and waiting',
      status: 'backlog',
      overrides: inAlpha(EPIC_LAUNCH),
    });
    world.dependencies.set('l1', ['c1']);
    world.dependencies.set('l2', ['x1']);
    world.dependencies.set('l4', ['c1', 'l3']);
  });

  const chooseLaunch = async (user: UserEvent): Promise<void> => {
    await chooseProject(user, 'Alpha');
    await chooseEpic(user, 'Launch');
  };

  const cardOf = async (title: string): Promise<HTMLElement> => {
    const link = await screen.findByRole('link', { name: title });
    const article = link.closest('article');
    if (article === null) throw new Error(`no card for ${title}`);
    return article;
  };

  it('[web-143] a blocked Todo card names its blocker even when that task is in another epic', async () => {
    const { user } = render('/');
    await chooseLaunch(user);

    const waiting = await cardOf('Launch waits for another epic');
    expect(within(waiting).getByText('Waits for Cleanup chore')).toBeInTheDocument();
  });

  it('[web-143] moving a blocked card is allowed and no control on the row is disabled', async () => {
    render('/list?status=proposals%2Cbacklog');
    const row = await screen.findByRole('listitem', { name: 'Launch parked and waiting' });
    expect(within(row).getByText('Waits for Cleanup chore').closest('.rumo-tag')).toHaveTextContent(
      'Waits for Cleanup chore+1',
    );
    expect(within(row).getByRole('button', { name: 'Move to Todo' })).toBeEnabled();
    expect(
      within(row).getByRole('button', { name: 'Move Launch parked and waiting' }),
    ).toBeEnabled();
  });
});

describe('a blocked proposal on the List', () => {
  const seedProposal = async (id: string, title: string): Promise<UiTaskListItem> =>
    world.seed({
      id,
      title,
      status: 'backlog',
      prompt: `Prompt of ${title}`,
      overrides: { createdBy: 'agent', proposed: true, createdAt: isoAt(-minutes(20)) },
    });

  beforeEach(async () => {
    await world.seed({ id: 'b1', title: 'Migrate the export', status: 'running' });
    await world.seed({ id: 'b2', title: 'Write the docs', status: 'todo' });
    await seedProposal('p1', 'Blocked proposal');
    await seedProposal('p2', 'Proposal with two blockers');
    await seedProposal('p3', 'Free proposal');
    world.dependencies.set('p1', ['b1']);
    world.dependencies.set('p2', ['b1', 'b2']);
  });

  const startDialog = async (user: UserEvent, row: string): Promise<HTMLElement> => {
    await user.click(
      within(await screen.findByRole('listitem', { name: row })).getByRole('button', {
        name: 'Start',
      }),
    );
    return screen.findByRole('dialog');
  };

  it('[web-143] the proposal row carries the mark and its Start stays enabled', async () => {
    render('/list?status=proposals%2Cbacklog');
    const row = await screen.findByRole('listitem', { name: 'Blocked proposal, not seen' });
    expect(within(row).getByText('Waits for Migrate the export')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Start' })).toBeEnabled();
    expect(within(row).getByRole('button', { name: 'Discard' })).toBeEnabled();
  });

  it('[web-145] the start dialog of a blocked proposal says what it waits for and offers Cancel, Start anyway, Start in that order', async () => {
    const { user } = render('/list?status=proposals%2Cbacklog');
    const dialog = await startDialog(user, 'Blocked proposal, not seen');

    const note = within(dialog).getByRole('note');
    expect(note).toHaveTextContent(
      'Waits for Migrate the export (Running). It moves to Todo and starts by itself when that task is done.',
    );
    expect(within(note).getByRole('link', { name: 'Migrate the export' })).toHaveAttribute(
      'href',
      '/tasks/b1',
    );
    const [start, anyway, cancel] = within(dialog).getAllByRole('button').toReversed();
    expect(cancel).toHaveAccessibleName('Cancel');
    expect(anyway).toHaveAccessibleName('Start anyway');
    expect(start).toHaveAccessibleName('Start');
  });

  it('[web-145] several blockers read as a count with each name as a link below', async () => {
    const { user } = render('/list?status=proposals%2Cbacklog');
    const dialog = await startDialog(user, 'Proposal with two blockers, not seen');

    const note = within(dialog).getByRole('note');
    expect(note).toHaveTextContent('Waits for 2 tasks.');
    expect(
      within(note)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Migrate the export', 'Write the docs']);
  });

  it('[web-145] an unblocked proposal opens the dialog as it was', async () => {
    const { user } = render('/list?status=proposals%2Cbacklog');
    const dialog = await startDialog(user, 'Free proposal, not seen');

    expect(within(dialog).queryByRole('note')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Start anyway' })).not.toBeInTheDocument();
  });

  it('[web-145] Start moves a blocked proposal to Todo with its prompt sealed again and no start-anyway call', async () => {
    const { user } = render('/list?status=proposals%2Cbacklog');
    const dialog = await startDialog(user, 'Blocked proposal, not seen');
    await user.click(within(dialog).getByRole('button', { name: 'Start' }));

    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(world.moves[0]).toMatchObject({ id: 'p1', status: 'todo' });
    expect(world.startedAnyway).toEqual([]);
  });

  it('[web-771] Start of a blocked proposal says it is in Blocked until what it waits for is done', async () => {
    const { user } = render('/list?status=proposals%2Cbacklog');
    const dialog = await startDialog(user, 'Blocked proposal, not seen');
    await user.click(within(dialog).getByRole('button', { name: 'Start' }));

    expect(
      await screen.findByText(
        (_, element) =>
          element?.tagName === 'LI' &&
          element.textContent?.includes(
            'Blocked proposal started. It is in Blocked until what it waits for is done.',
          ) === true,
      ),
    ).toBeInTheDocument();
  });

  it('[web-771] Move to Todo of a Backlog task with open blockers says it moved to Blocked', async () => {
    await world.seed({ id: 'w9', title: 'Parked and waiting', status: 'backlog' });
    world.dependencies.set('w9', ['b1']);
    const { user } = render('/list?status=backlog');
    await user.click(
      within(await screen.findByRole('listitem', { name: 'Parked and waiting' })).getByRole(
        'button',
        { name: 'Move to Todo' },
      ),
    );

    expect(
      await screen.findByText(
        (_, element) =>
          element?.tagName === 'LI' &&
          element.textContent?.includes(
            'Parked and waiting moved to Blocked until what it waits for is done.',
          ) === true,
      ),
    ).toBeInTheDocument();
  });

  it('[web-230] a refused Start anyway says so under the row and in a toast', async () => {
    world.failCommand = startAnywayClientTaskRoute.path;
    const { user } = render('/list?status=proposals%2Cbacklog');
    const dialog = await startDialog(user, 'Blocked proposal, not seen');
    await user.click(within(dialog).getByRole('button', { name: 'Start anyway' }));

    const sentence = 'The task could not be started. The server refused it in its current state.';
    expect(await inPlace(sentence)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(sentence);
  });

  it('[web-145] Start anyway seals the prompt again, starts the proposal now and leaves a notice with no error', async () => {
    const { user } = render('/list?status=proposals%2Cbacklog');
    const dialog = await startDialog(user, 'Blocked proposal, not seen');
    const prompt = within(dialog).getByRole('textbox', { name: 'Prompt' });
    await user.clear(prompt);
    await user.type(prompt, 'Run it now');
    await user.click(within(dialog).getByRole('button', { name: 'Start anyway' }));

    await waitFor(() => expect(world.startedAnyway).toHaveLength(1));
    const [call] = world.startedAnyway;
    expect(call?.id).toBe('p1');
    expect(world.moves).toEqual([]);
    expect(
      await open(
        await OWNER_KEYS,
        bindings.input({
          origin: { task: 'p1' },
          creator: 'user',
          forkOf: null,
          agent: null,
          directoryId: null,
        }),
        String(call?.startInput),
      ),
    ).toBe('Run it now');
    expect(
      await screen.findByText(
        (_, element) =>
          element?.tagName === 'LI' &&
          element.textContent?.includes('Blocked proposal') === true &&
          element.textContent.includes('started. It is in Todo.'),
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('[web-145] both buttons are disabled while the prompt is empty', async () => {
    const { user } = render('/list?status=proposals%2Cbacklog');
    const dialog = await startDialog(user, 'Blocked proposal, not seen');
    await user.clear(within(dialog).getByRole('textbox', { name: 'Prompt' }));

    expect(within(dialog).getByRole('button', { name: 'Start' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Start anyway' })).toBeDisabled();
  });
});

describe('the task page', () => {
  beforeEach(async () => {
    await world.seed({ id: 'open1', title: 'Migrate the export', status: 'running' });
    await world.seed({ id: 'met1', title: 'Cut the release', status: 'done' });
    await world.seed({
      id: 'dead1',
      title: 'Abandoned work',
      status: 'todo',
      overrides: { closed: true },
    });
    await world.seed({ id: 'w1', title: 'The waiting task', status: 'todo' });
    world.dependencies.set('w1', ['met1', 'open1', 'dead1']);
  });

  it('[web-145] lists each task waited for with a link and a status, the unmet ones first, and says it starts by itself', async () => {
    render('/tasks/w1');
    const line = await screen.findByRole('group', { name: 'Waits for' });

    const links = within(line).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Migrate the export',
      'Abandoned work',
      'Cut the release',
    ]);
    expect(links[0]).toHaveAttribute('href', '/tasks/open1');
    expect(line).toHaveTextContent(
      /^Waits for 3 tasks\s*Migrate the export\s*Running\s*Abandoned work\s*Closed\s*Cut the release\s*Done\s*Starts by itself when done\.$/,
    );
  });

  it('[web-145] says it waits when moved to Todo for a Backlog task', async () => {
    await world.seed({ id: 'w2', title: 'Parked and waiting', status: 'backlog' });
    world.dependencies.set('w2', ['open1']);
    render('/tasks/w2');

    const line = await screen.findByRole('group', { name: 'Waits for' });
    expect(line).toHaveTextContent('Waits when moved to Todo.');
  });

  it('[web-145] Start anyway starts the task in one click and the line goes', async () => {
    const { user } = render('/tasks/w1');
    const box = await screen.findByRole('region', { name: 'Task actions' });
    await user.click(await within(box).findByRole('button', { name: 'Start anyway' }));

    await waitFor(() => expect(world.startedAnyway).toEqual([{ id: 'w1' }]));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Waits for' })).toBeNull());
  });

  it('[web-145] focus moves to the title when a keyboard Start anyway removes the button', async () => {
    const { user } = render('/tasks/w1');
    const box = await screen.findByRole('region', { name: 'Task actions' });
    (await within(box).findByRole('button', { name: 'Start anyway' })).focus();
    await user.keyboard('{Enter}');

    await waitFor(() => expect(screen.queryByRole('group', { name: 'Waits for' })).toBeNull());
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'The waiting task' })).toHaveFocus(),
    );
  });

  it('[web-145] [web-392] a refusal shows in the error line and in a toast with its reason, and the notice stays', async () => {
    const { user } = render('/tasks/w1');
    const box = await screen.findByRole('region', { name: 'Task actions' });
    const start = await within(box).findByRole('button', { name: 'Start anyway' });
    world.failCommand = startAnywayClientTaskRoute.path;
    await user.click(start);

    const sentence = 'The task could not be started. The server refused it in its current state.';
    await waitFor(() =>
      expect(document.querySelector('.rumo-task-error-sentence')).toHaveTextContent(sentence),
    );
    expect(toastOf()).toHaveTextContent(sentence);
    expect(within(box).getByRole('button', { name: 'Start anyway' })).toBeEnabled();
    expect(screen.getByRole('group', { name: 'Waits for' })).toBeInTheDocument();
  });

  it('[web-145] a running task lists what it waited for with no Start anyway', async () => {
    await world.seed({ id: 'r1', title: 'Already running', status: 'running' });
    world.dependencies.set('r1', ['open1']);
    render('/tasks/r1');

    const line = await screen.findByRole('group', { name: 'Waits for' });
    expect(within(line).queryByRole('button', { name: 'Start anyway' })).not.toBeInTheDocument();
    expect(line).not.toHaveTextContent('Starts by itself');
  });

  it('[web-145] a blocked proposal opens the start dialog from the line instead of starting without its prompt', async () => {
    await world.seed({
      id: 'p9',
      title: 'Proposed and waiting',
      status: 'backlog',
      overrides: { createdBy: 'agent', proposed: true },
    });
    world.dependencies.set('p9', ['open1']);
    const { user } = render('/tasks/p9');
    const line = await screen.findByRole('group', { name: 'Waits for' });
    await user.click(within(line).getByRole('button', { name: 'Start anyway' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Start anyway' })).toBeVisible();
    expect(world.startedAnyway).toEqual([]);
  });

  it('[web-145] a blocked Todo task says it waits in its notice and no longer says queued', async () => {
    render('/tasks/w1');
    await screen.findByRole('group', { name: 'Waits for' });

    expect(screen.getByRole('group', { name: 'Waits for' })).toHaveTextContent('Starts by itself');
    expect(screen.queryByText('queued')).toBeNull();
    expect(screen.getByText('waits')).toBeInTheDocument();
  });

  it('[web-145] a Todo task whose dependencies are all met says queued beside its status', async () => {
    await world.seed({ id: 'w3', title: 'Ready to go', status: 'todo' });
    world.dependencies.set('w3', ['met1']);
    render('/tasks/w3');

    expect(await screen.findByRole('group', { name: 'Waits for' })).toHaveTextContent(
      /^Waited for 1 task/,
    );
    expect(screen.getByText('queued')).toBeInTheDocument();
  });

  it('[web-145] a Todo task whose dependencies are all done lists them with no Start anyway and no note', async () => {
    await world.seed({ id: 'w4', title: 'Nothing left to wait for', status: 'todo' });
    world.dependencies.set('w4', ['met1']);
    render('/tasks/w4');

    const line = await screen.findByRole('group', { name: 'Waits for' });
    expect(within(line).getByRole('link', { name: 'Cut the release' })).toBeInTheDocument();
    expect(within(line).queryByRole('button', { name: 'Start anyway' })).not.toBeInTheDocument();
    expect(line).not.toHaveTextContent('Starts by itself');
  });

  it('[web-152] a delayed Todo task that also waits says both beside its status', async () => {
    await world.seed({
      id: 'late',
      title: 'Late and blocked',
      status: 'todo',
      overrides: { notBefore: isoAt(minutes(90)) },
    });
    world.dependencies.set('late', ['open1']);
    render('/tasks/late');

    expect(await screen.findByText(/^waits, starts in /)).toBeInTheDocument();
  });

  it('[web-152] a paused Todo task that also waits does not promise to resume', async () => {
    await world.seed({
      id: 'late',
      title: 'Paused and blocked',
      status: 'todo',
      overrides: { paused: true, next: 'resume' },
    });
    world.dependencies.set('late', ['open1']);
    render('/tasks/late');

    expect(await screen.findByText('Paused to free its slot.')).toHaveAttribute('role', 'note');
  });

  it('[web-152] a delayed Todo task that waits for nothing says only when it starts', async () => {
    await world.seed({
      id: 'late2',
      title: 'Late and free',
      status: 'todo',
      overrides: { notBefore: isoAt(minutes(90)) },
    });
    render('/tasks/late2');

    expect(await screen.findByText(/^starts in /)).toBeInTheDocument();
  });

  it('[web-143] asks for the dependencies of the task only when the server lists them', async () => {
    render('/tasks/w1');
    await screen.findByRole('group', { name: 'Waits for' });
    expect(
      world.requests.some(
        (request) =>
          request.includes(getClientTaskRoute.path) && request.includes('withWaitsFor=true'),
      ),
    ).toBe(true);
  });

  it('[web-143] shows no line against a server without dependencies', async () => {
    world.features = ['projects', 'epics'];
    render('/tasks/w1');

    expect(await screen.findByRole('heading', { name: 'The waiting task' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Waits for' })).not.toBeInTheDocument();
  });
});
