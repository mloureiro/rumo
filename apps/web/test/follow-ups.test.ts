import { screen, waitFor, within } from '@testing-library/react';
import { bindings, open } from '@rumo/sealing';
import { configureClientTaskRoute } from '@rumo/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OWNER_KEYS, frozenClock } from './board-world.js';
import { renderApp } from './render.js';
import { media } from './setup.js';
import { TaskWorld } from './task-world.js';

const ID = 'parent';
const DESCRIPTION = 'They start without you.';
const ALSO_STARTS = 'Turning it on starts the proposals here too.';
const PROPOSAL = { status: 'backlog', createdBy: 'agent', proposed: true } as const;

let world: TaskWorld;

const openTask = (search = '') => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path: `/tasks/${ID}${search}`, check: world.check, clock: frozenClock });
};

const followUp = async (
  id: string,
  title: string,
  seed: Omit<Parameters<TaskWorld['seed']>[0], 'id' | 'title'>,
) => {
  world.parentOf.set(id, ID);
  await world.seed({ id, title, ...seed });
};

const proposal = (id: string, title: string, prompt = title) =>
  followUp(id, title, { status: 'backlog', prompt, overrides: PROPOSAL });

const section = () => screen.findByRole('region', { name: 'Follow-ups' });

const rowOf = async (title: string): Promise<HTMLElement> => {
  const link = await within(await section()).findByRole('link', { name: title });
  return link.closest('li') as HTMLElement;
};

const settings = () => screen.findByRole('complementary', { name: 'Details' });

const theSwitch = async () =>
  within(await settings()).findByRole('switch', { name: 'Agent may start its follow-ups' });

beforeEach(async () => {
  world = new TaskWorld({ session: 'not-required' });
  world.features = ['follow-up-start'];
  await world.seed({ id: ID, title: 'Kickstart', status: 'needs-me' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the Follow-ups section', () => {
  it('[web-464] a task with no follow-ups has the switch in Details and no list', async () => {
    openTask();

    expect(await theSwitch()).not.toBeChecked();
    expect(within(await settings()).getByText(DESCRIPTION, { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Follow-ups' })).not.toBeInTheDocument();
  });

  it('[web-464] without the server feature a task with no follow-ups has no section', async () => {
    world.features = [];
    openTask();

    await screen.findByRole('region', { name: 'Labels' });
    expect(screen.queryByRole('region', { name: 'Follow-ups' })).not.toBeInTheDocument();
    expect(world.requests.join(' ')).not.toContain('withFollowUpStart');
  });

  it('[web-464] without the server feature the follow-ups are listed with no switch', async () => {
    world.features = [];
    await followUp('f1', 'First', { status: 'todo' });
    await followUp('f2', 'Second', { status: 'done' });
    openTask();

    expect(await rowOf('First')).toHaveTextContent('Todo');
    expect(await rowOf('Second')).toHaveTextContent('Done');
    expect(screen.queryByRole('switch', { name: /follow-ups/ })).not.toBeInTheDocument();
  });

  it('[web-466] each row has its mark and its link, and only an open proposal has Start', async () => {
    await followUp('f1', 'Finished', { status: 'done' });
    await followUp('f2', 'Working', { status: 'running' });
    await proposal('f3', 'Suggested');
    await followUp('f4', 'Dropped', {
      status: 'backlog',
      overrides: { ...PROPOSAL, closed: true },
    });
    openTask();

    for (const [title, mark, id] of [
      ['Finished', 'Done', 'f1'],
      ['Working', 'Running', 'f2'],
      ['Suggested', 'Proposed', 'f3'],
      ['Dropped', 'Closed', 'f4'],
    ] as const) {
      const row = await rowOf(title);
      expect(row).toHaveTextContent(mark);
      expect(within(row).getByRole('link', { name: title })).toHaveAttribute(
        'href',
        `/tasks/${id}`,
      );
      expect(within(row).queryByRole('button', { name: 'Start' }) !== null).toBe(id === 'f3');
    }
  });

  it('[web-635] a proposal not looked at reads Unseen and a queued follow-up with an open blocker reads waits', async () => {
    world.features = ['follow-up-start', 'proposal-seen', 'dependencies'];
    await world.seed({ id: 'open', title: 'Blocker', status: 'running' });
    await followUp('f1', 'Queued', { status: 'todo' });
    await followUp('f2', 'Free', { status: 'todo' });
    await proposal('f3', 'New idea');
    await followUp('f4', 'Known idea', {
      status: 'backlog',
      overrides: { ...PROPOSAL, proposalSeenAt: '2026-01-01T00:00:00.000Z' },
    });
    world.dependencies.set('f1', ['open']);
    openTask();

    await waitFor(async () => expect(await rowOf('Queued')).toHaveTextContent(/waits$/));
    expect(await rowOf('New idea')).toHaveTextContent('ProposedUnseen');
    expect(await rowOf('Free')).not.toHaveTextContent('waits');
    expect(await rowOf('Known idea')).not.toHaveTextContent('Unseen');
  });

  it('[web-466] Details names the parent', async () => {
    await world.seed({ id: 'root', title: 'Root', status: 'needs-me' });
    world.parentOf.set(ID, 'root');
    await followUp('f1', 'First', { status: 'todo' });
    openTask();

    await rowOf('First');
    const details = screen.getByRole('complementary', { name: 'Details' });
    expect(
      within(within(details).getByRole('region', { name: 'Parent' })).getByRole('link', {
        name: 'Root',
      }),
    ).toHaveAttribute('href', '/tasks/root');
  });

  it('[web-465] below 75em the Details tab lists them at once under their count', async () => {
    media.phone = true;
    await followUp('f1', 'Working', { status: 'running' });
    await proposal('f2', 'Suggested');
    openTask('?tab=details');

    expect(await rowOf('Working')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Follow-ups · 2' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Follow-ups/ })).not.toBeInTheDocument();
  });
});

describe('the follow-up switch', () => {
  it('[web-467] applies on change through configure and says Saved', async () => {
    const { user } = openTask();
    await user.click(await theSwitch());

    await waitFor(() => expect(world.configures).toEqual([{ id: ID, startsFollowUps: true }]));
    expect(await within(await settings()).findByText('Saved')).toBeInTheDocument();
    await waitFor(async () => expect(await theSwitch()).toBeChecked());
  });

  it('[web-467] a refused change says so beside it and shows the stored value', async () => {
    world.failCommand = configureClientTaskRoute.path;
    const { user } = openTask();
    await user.click(await theSwitch());

    expect(await within(await settings()).findByRole('alert')).toHaveTextContent(
      'Not saved. Try again.',
    );
    expect(await theSwitch()).not.toBeChecked();
  });

  it('[web-467] says it also starts the proposals only while off with an open proposal', async () => {
    await proposal('f1', 'Suggested');
    const { user } = openTask();
    await rowOf('Suggested');
    expect(within(await settings()).getByText(ALSO_STARTS, { exact: false })).toBeInTheDocument();

    await user.click(await theSwitch());
    await waitFor(async () => expect(await theSwitch()).toBeChecked());

    expect(within(await settings()).queryByText(ALSO_STARTS, { exact: false })).toBeNull();
  });

  it('[web-467] does not mention proposals when none is open', async () => {
    await followUp('f1', 'Finished', { status: 'done' });
    openTask();

    await rowOf('Finished');
    expect(within(await settings()).queryByText(ALSO_STARTS, { exact: false })).toBeNull();
  });
});

describe("a proposal row's Start", () => {
  const press = async (user: ReturnType<typeof openTask>['user'], title: string) => {
    await user.click(within(await rowOf(title)).getByRole('button', { name: 'Start' }));
    return screen.findByRole('dialog', { name: `Start proposal: ${title}` });
  };

  it('[web-468] shows that prompt and moves it to Todo sealed as the user, without a reload', async () => {
    world.features.push('proposal-seen');
    await proposal('f1', 'Suggested', 'Add the invoices table');
    const { user } = openTask();

    const dialog = await press(user, 'Suggested');
    expect(within(dialog).getByRole('textbox', { name: 'Prompt' })).toHaveValue(
      'Add the invoices table',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Start' }));

    await waitFor(async () => expect(await rowOf('Suggested')).toHaveTextContent('Todo'));
    expect(world.seenCalls).toEqual([['f1']]);
    const [move] = world.moves;
    expect(move).toMatchObject({ id: 'f1', status: 'todo' });
    expect(
      await open(
        await OWNER_KEYS,
        bindings.input({ origin: { task: 'f1' }, creator: 'user' }),
        String(move?.startInput),
      ),
    ).toBe('Add the invoices table');
    await waitFor(async () =>
      expect(
        within(await rowOf('Suggested')).getByRole('link', { name: 'Suggested' }),
      ).toHaveFocus(),
    );
  });

  it('[web-468] a blocked proposal can be started anyway', async () => {
    world.features.push('dependencies');
    await world.seed({ id: 'first', title: 'First step', status: 'todo' });
    await proposal('f1', 'Suggested');
    world.dependencies.set('f1', ['first']);
    const { user } = openTask();

    const dialog = await press(user, 'Suggested');
    expect(within(dialog).getByRole('note')).toHaveTextContent('Waits for First step');
    await user.click(within(dialog).getByRole('button', { name: 'Start anyway' }));

    await waitFor(() => expect(world.startedAnyway).toHaveLength(1));
    expect(world.startedAnyway[0]).toMatchObject({ id: 'f1' });
    expect(world.moves).toEqual([]);
  });

  it('[web-468] a refusal shows under the row', async () => {
    world.refusedMoves = 'The task changed.';
    await proposal('f1', 'Suggested');
    const { user } = openTask();

    const dialog = await press(user, 'Suggested');
    await user.click(within(dialog).getByRole('button', { name: 'Start' }));

    expect(await within(await rowOf('Suggested')).findByText(/could not be started/)).toBeVisible();
    expect(within(await rowOf('Suggested')).getByRole('button', { name: 'Start' })).toBeEnabled();
  });
});
