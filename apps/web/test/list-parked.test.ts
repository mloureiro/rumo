import {
  markProposalsSeenClientTaskRoute,
  moveClientTaskRoute,
  setClosedClientTaskRoute,
} from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markSeen } from '../src/routes/list/proposal-seen.js';
import { LEAN_LIST_FEATURE } from '../src/tasks/task-list.js';
import type { ServerClient } from '../src/transport/client.js';
import { OWNER_KEYS, frozenClock, isoAt, minutes } from './board-world.js';
import { dragCard } from './board-drag.js';
import { inPlace, toastOf } from './page-helpers.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { PAGE_ORIGIN, alreadyUnlocked, renderApp } from './render.js';
import { createBrowserRegistry, type ConnectionCheck } from '../src/servers/index.js';
import { media } from './setup.js';
import { TaskWorld } from './task-world.js';
import { chooseProject } from './scope.js';

const DISCARD_RUNNING =
  'The task could not be discarded. It is running: wait until it reports back.';
const REORDER_RUNNING = "Couldn't move Alpha. It is running: wait until it reports back.";
const MOVE_RUNNING = 'The task could not be moved. It is running: wait until it reports back.';
const SEEN = 'proposal-seen';
const B_ORIGIN = 'https://b.example';

let world: TaskWorld;

const PARKED = '/list?status=proposals,backlog';

const openParked = (target: TaskWorld = world) => {
  vi.stubGlobal('fetch', target.fetch);
  return renderApp({ path: PARKED, check: target.check, clock: frozenClock });
};

const proposal = (id: string, title: string, overrides: Record<string, unknown> = {}) =>
  world.seed({
    id,
    title,
    status: 'backlog',
    prompt: `Prompt of ${title}`,
    overrides: { createdBy: 'agent', proposed: true, createdAt: isoAt(-minutes(20)), ...overrides },
  });

const parked = (id: string, title: string, overrides: Record<string, unknown> = {}) =>
  world.seed({ id, title, status: 'backlog', overrides });

const rowOf = async (name: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole('listitem', { name });

const proposedSection = () => screen.findByRole('region', { name: /^Proposed by agents \d+/ });
const backlogSection = () => screen.findByRole('region', { name: /^Backlog \d+/ });

beforeEach(() => {
  world = new TaskWorld({ session: 'not-required' });
  world.features = [SEEN];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sections', () => {
  it('[web-110] shows proposals apart from parked tasks, each with its count', async () => {
    await proposal('p1', 'Add a retry budget');
    await proposal('p2', 'Cover the login path');
    await parked('b1', 'Write a changelog generator');
    openParked();

    const proposed = await proposedSection();
    expect(within(proposed).getByRole('heading', { name: 'Proposed by agents' })).toBeVisible();
    expect(within(proposed).getAllByRole('listitem')).toHaveLength(2);
    const backlog = await backlogSection();
    expect(within(backlog).getAllByRole('listitem')).toHaveLength(1);
    expect(within(backlog).getByText('By priority, then your order')).toBeVisible();
  });

  it('[web-110] marks unseen proposals with a dot and a not-seen name, and counts them', async () => {
    await proposal('p1', 'Unseen one');
    await proposal('p2', 'Unseen two');
    await proposal('p3', 'Seen one', { proposalSeenAt: isoAt(-minutes(5)) });
    openParked();

    expect(await rowOf('Unseen one, not seen')).toBeVisible();
    expect(await rowOf('Seen one')).toBeVisible();
    expect(within(await proposedSection()).getByText('2 new')).toBeVisible();
  });

  it('[web-110] asks the server for the seen state and marks nothing on load', async () => {
    await proposal('p1', 'Unseen one');
    openParked();
    await rowOf('Unseen one, not seen');

    expect(world.listQueries.every((query) => query.includes('withProposalSeen=true'))).toBe(true);
    expect(world.seenCalls).toEqual([]);
  });

  it('[web-110] a server without the seen feature lists every proposal with no seen controls', async () => {
    world.features = [];
    await proposal('p1', 'Proposal one');
    await proposal('p2', 'Proposal two');
    const { user } = openParked();

    expect(await rowOf('Proposal one')).toBeVisible();
    expect(world.listQueries.every((query) => !query.includes('withProposalSeen'))).toBe(true);
    const proposed = await proposedSection();
    expect(within(proposed).queryByText(/new$/)).not.toBeInTheDocument();
    expect(within(proposed).queryByRole('button', { name: 'Mark all seen' })).toBeNull();

    await user.click(within(await rowOf('Proposal one')).getByRole('button', { name: 'Start' }));
    await screen.findByRole('dialog');
    expect(world.seenCalls).toEqual([]);
  });

  it('[web-110] names the parent task in a proposal origin and falls back without it', async () => {
    await world.seed({ id: 'parent', title: 'Migrate the export', status: 'running' });
    await proposal('p1', 'With a parent', { parentId: 'parent' });
    await proposal('p2', 'Without a parent');
    openParked();

    const withParent = await rowOf(/^With a parent/);
    expect(within(withParent).getByRole('link', { name: 'Migrate the export' })).toHaveAttribute(
      'href',
      '/tasks/parent',
    );
    expect(
      within(await rowOf(/^Without a parent/)).getByText('Proposed by an agent'),
    ).toBeVisible();
  });

  it('[web-110] a proposal row offers Discard then Start, in that order', async () => {
    await proposal('p1', 'Proposed work');
    openParked();

    const row = await rowOf('Proposed work, not seen');
    expect(
      Array.from(row.querySelectorAll('button[data-action]')).map((button) => button.textContent),
    ).toEqual(['Discard', 'Start']);
    expect(within(row).queryByRole('button', { name: /^Review/ })).toBeNull();
  });

  it('[web-110] says how long ago a proposal was made, on a phone too', async () => {
    media.phone = true;
    await proposal('p1', 'Phone proposal');
    openParked();

    const proposed = await proposedSection();
    expect(within(proposed).getByRole('heading', { name: 'Proposed by agents' })).toBeVisible();
    expect(within(proposed).getByText('20 min ago')).toBeVisible();
  });
});

describe('empty states', () => {
  it('[web-110] with nothing at all, explains Backlog and opens New task with When: Backlog', async () => {
    const { user } = openParked();

    expect(await screen.findByRole('heading', { name: 'Nothing parked yet' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'New backlog task' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('radio', { name: 'Backlog' })).toBeChecked();
  });

  it('[web-110] with proposals and nothing parked, the Backlog section says so', async () => {
    await proposal('p1', 'Only a proposal');
    openParked();

    const backlog = await screen.findByRole('region', { name: 'Backlog 0' });
    expect(within(backlog).getByRole('button', { name: 'New task in Backlog' })).toBeEnabled();
  });

  it('[web-110] shows the order caption only while something is parked', async () => {
    await proposal('p1', 'Only a proposal');
    openParked();
    await screen.findByRole('region', { name: 'Backlog 0' });

    expect(screen.queryByText('By priority, then your order')).not.toBeInTheDocument();
  });

  it('[web-472] a shown group with no proposals says so', async () => {
    await parked('b1', 'Plain task');
    openParked();

    await backlogSection();
    const proposed = await screen.findByRole('region', { name: 'Proposed by agents 0' });
    expect(
      within(proposed).getByText("No proposals. An agent's follow-up tasks land here."),
    ).toBeVisible();
  });
});

describe('Start', () => {
  it('[web-129] the submit keys start the proposal from its prompt', async () => {
    await proposal('p1', 'Proposed work');
    const { user } = openParked();
    await user.click(
      within(await rowOf('Proposed work, not seen')).getByRole('button', { name: 'Start' }),
    );
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('textbox', { name: 'Prompt' }));
    await user.keyboard('{Control>}{Enter}{/Control}');

    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('[web-030] shows the editable prompt before anything moves and marks the proposal seen', async () => {
    await proposal('p1', 'Proposed work');
    const { user } = openParked();

    await user.click(
      within(await rowOf('Proposed work, not seen')).getByRole('button', { name: 'Start' }),
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('textbox', { name: 'Prompt' })).toHaveValue(
      'Prompt of Proposed work',
    );
    expect(world.moves).toHaveLength(0);
    await waitFor(() => expect(world.seenCalls).toEqual([['p1']]));
    expect(await rowOf('Proposed work')).toBeVisible();
  });

  it('[web-030] on a server that lists tasks without prompts, fetches the prompt when starting', async () => {
    world.features = [SEEN, LEAN_LIST_FEATURE];
    await proposal('p1', 'Proposed work');
    const { user } = openParked();
    await rowOf('Proposed work, not seen');
    expect(world.listQueries.every((query) => query.includes('withoutInput=true'))).toBe(true);

    await user.click(
      within(await rowOf('Proposed work, not seen')).getByRole('button', { name: 'Start' }),
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('textbox', { name: 'Prompt' })).toHaveValue(
      'Prompt of Proposed work',
    );
  });

  it('[web-030] confirming starts the proposal with the prompt sealed as the user', async () => {
    await proposal('p1', 'Proposed work');
    const { user } = openParked();
    await user.click(
      within(await rowOf('Proposed work, not seen')).getByRole('button', { name: 'Start' }),
    );

    const dialog = await screen.findByRole('dialog');
    const prompt = within(dialog).getByRole('textbox', { name: 'Prompt' });
    await user.clear(prompt);
    await user.type(prompt, 'Do it my way');
    await user.click(within(dialog).getByRole('button', { name: 'Start' }));

    await waitFor(() => expect(world.moves).toHaveLength(1));
    const move = world.moves[0] as { id: string; status: string; startInput: string };
    expect(move).toMatchObject({ id: 'p1', status: 'todo' });
    expect(move.startInput).not.toContain('Do it my way');
    const opened = await open(
      await OWNER_KEYS,
      bindings.input({ origin: { task: 'p1' }, creator: 'user' }),
      move.startInput,
    );
    expect(opened).toBe('Do it my way');
    await waitFor(() =>
      expect(screen.queryByRole('listitem', { name: /^Proposed work/ })).not.toBeInTheDocument(),
    );
  });

  it("[web-129] the dialog's footer reads Cancel then Start and Cancel closes it without moving", async () => {
    await proposal('p1', 'Proposed work');
    const { user } = openParked();
    await user.click(
      within(await rowOf('Proposed work, not seen')).getByRole('button', { name: 'Start' }),
    );
    const dialog = within(await screen.findByRole('dialog'));

    const [last, before] = dialog.getAllByRole('button').toReversed();
    expect(last).toHaveAccessibleName('Start');
    expect(before).toHaveAccessibleName('Cancel');
    expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveAttribute('type', 'button');
    await user.type(dialog.getByRole('textbox', { name: 'Prompt' }), ' tweaked');
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(world.moves).toHaveLength(0);
    const row = await rowOf('Proposed work');
    expect(row).toBeVisible();
    await user.click(within(row).getByRole('button', { name: 'Start' }));
    const reopened = within(await screen.findByRole('dialog'));
    expect(reopened.getByRole('textbox', { name: 'Prompt' })).toHaveValue(
      'Prompt of Proposed work tweaked',
    );
  });

  it('[web-030] closing the prompt leaves the proposal in Backlog, already seen', async () => {
    await proposal('p1', 'Proposed work');
    const { user } = openParked();
    await user.click(
      within(await rowOf('Proposed work, not seen')).getByRole('button', { name: 'Start' }),
    );
    const dialog = await screen.findByRole('dialog');
    await waitFor(() =>
      expect(within(dialog).getByRole('textbox', { name: 'Prompt' })).toHaveFocus(),
    );

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(world.moves).toHaveLength(0);
    expect(await rowOf('Proposed work')).toBeVisible();
    expect(within(await proposedSection()).queryByText(/new$/)).not.toBeInTheDocument();
  });
});

describe('Discard', () => {
  it('[web-110] closes the proposal without asking and it leaves the page', async () => {
    await proposal('p1', 'Doomed');
    await proposal('p2', 'Kept');
    const { user } = openParked();

    await user.click(
      within(await rowOf('Doomed, not seen')).getByRole('button', { name: 'Discard' }),
    );

    await waitFor(() =>
      expect(world.commandsTo(setClosedClientTaskRoute)).toEqual([{ id: 'p1', closed: true }]),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole('listitem', { name: /^Doomed/ })).not.toBeInTheDocument(),
    );
    expect(await rowOf('Kept, not seen')).toBeVisible();
  });

  it('[web-110] [web-347] shows a failure with its icon under the row and keeps the proposal', async () => {
    await proposal('p1', 'Stubborn');
    world.failCommand = setClosedClientTaskRoute.path;
    const { user } = openParked();

    await user.click(
      within(await rowOf('Stubborn, not seen')).getByRole('button', { name: 'Discard' }),
    );

    const row = await rowOf('Stubborn, not seen');
    const alert = await within(row).findByRole('alert');
    expect(alert).toBeVisible();
    expect(alert.querySelector('svg')).not.toBeNull();
    expect(within(row).getByText(DISCARD_RUNNING)).toBeVisible();
    expect(toastOf()).toHaveTextContent(DISCARD_RUNNING);
    expect(within(row).getByRole('button', { name: 'Discard' })).toBeEnabled();
  });

  it('[web-311] with the list failing, a refused Discard keeps the refresh warning beside the row failure', async () => {
    await proposal('p1', 'Stubborn');
    const { user } = openParked();
    const row = await rowOf('Stubborn, not seen');
    world.listStatus = 503;
    await act(async () => world.push('changed'));
    await screen.findByText(/could not refresh/i);
    world.failCommand = setClosedClientTaskRoute.path;
    let release: () => void = () => undefined;
    world.holdWrites = new Promise<void>((resolve) => {
      release = resolve;
    });

    await user.click(within(row).getByRole('button', { name: 'Discard' }));

    await waitFor(() =>
      expect(screen.queryByRole('listitem', { name: /^Stubborn/ })).not.toBeInTheDocument(),
    );
    expect(screen.getByText(/could not refresh/i)).toBeVisible();
    release();
    expect(
      await within(await rowOf('Stubborn, not seen')).findByText(DISCARD_RUNNING),
    ).toBeVisible();
    expect(screen.getByText(/could not refresh/i)).toBeVisible();
  });

  it('[web-230] shows a refused Start under the row and in a toast', async () => {
    await proposal('p1', 'Stubborn');
    world.failCommand = moveClientTaskRoute.path;
    const { user } = openParked();
    await user.click(
      within(await rowOf('Stubborn, not seen')).getByRole('button', { name: 'Start' }),
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start' }),
    );

    const row = await rowOf('Stubborn');
    const sentence = 'The task could not be started. The server refused it in its current state.';
    expect(await within(row).findByText(sentence)).toBeVisible();
    expect(await inPlace(sentence)).toBeInTheDocument();
    expect(toastOf()).toHaveTextContent(sentence);
  });
});

describe('focus after a row leaves', () => {
  const undoButton = () => screen.findByRole('button', { name: 'Undo' });

  it('[web-477] goes to the Undo of the confirmation that takes the row place', async () => {
    await proposal('p1', 'First');
    await proposal('p2', 'Second');
    const { user } = openParked();

    await user.click(
      within(await rowOf('First, not seen')).getByRole('button', { name: 'Discard' }),
    );

    const undo = await undoButton();
    await waitFor(() => expect(undo).toHaveFocus());
  });

  it('[web-477] goes to the Undo after Start', async () => {
    await proposal('p1', 'First', { proposalSeenAt: isoAt(-minutes(5)) });
    const { user } = openParked();
    await user.click(within(await rowOf('First')).getByRole('button', { name: 'Start' }));

    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start' }),
    );

    const undo = await undoButton();
    await waitFor(() => expect(undo).toHaveFocus());
  });

  it("[web-110] keeps focus on the failed row's own action when Discard fails", async () => {
    await proposal('p1', 'First');
    await proposal('p2', 'Second');
    world.failCommand = setClosedClientTaskRoute.path;
    const { user } = openParked();

    await user.click(
      within(await rowOf('First, not seen')).getByRole('button', { name: 'Discard' }),
    );

    const row = await rowOf('First, not seen');
    await within(row).findByRole('alert');
    await waitFor(() => expect(within(row).getByRole('button', { name: 'Discard' })).toHaveFocus());
  });

  it("[web-110] keeps focus on the failed row's own action when Move to Todo fails", async () => {
    await parked('b1', 'Alpha');
    await parked('b2', 'Bravo');
    const { user } = openParked();
    await screen.findByRole('listitem', { name: 'Alpha' });
    const answer = world.fetch;
    vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) =>
      String(input).includes('tasks/move')
        ? Promise.resolve(
            new Response(
              JSON.stringify({ error: { code: 'conflict', message: 'The task changed.' } }),
              {
                status: 409,
                headers: { 'content-type': 'application/json' },
              },
            ),
          )
        : answer(input, init),
    );

    await user.click(
      within(screen.getByRole('listitem', { name: 'Alpha' })).getByRole('button', {
        name: 'Move to Todo',
      }),
    );

    const row = await screen.findByRole('listitem', { name: 'Alpha' });
    await within(row).findByRole('alert');
    expect(toastOf()).toHaveTextContent(MOVE_RUNNING);
    await waitFor(() =>
      expect(within(row).getByRole('button', { name: 'Move to Todo' })).toHaveFocus(),
    );
  });

  it('[web-110] Mark all seen leaves focus on the Proposed heading', async () => {
    await proposal('p1', 'Unseen one');
    const { user } = openParked();
    await rowOf('Unseen one, not seen');

    await user.click(
      within(await proposedSection()).getByRole('button', { name: 'Mark all seen' }),
    );

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Proposed by agents', level: 2 })).toHaveFocus(),
    );
  });
});

describe('Mark all seen', () => {
  it('[web-110] sends the unseen proposals shown and no others, then clears the count', async () => {
    await proposal('p1', 'Unseen one');
    await proposal('p2', 'Unseen two');
    await proposal('p3', 'Seen one', { proposalSeenAt: isoAt(-minutes(5)) });
    const { user } = openParked();
    await rowOf('Unseen one, not seen');

    await user.click(
      within(await proposedSection()).getByRole('button', { name: 'Mark all seen' }),
    );

    await waitFor(() => expect(world.seenCalls).toEqual([['p1', 'p2']]));
    await waitFor(async () =>
      expect(within(await proposedSection()).queryByText(/new$/)).not.toBeInTheDocument(),
    );
    expect(await rowOf('Unseen one')).toBeVisible();
  });

  it('[web-230] [web-347] a refused mark says so with an icon beside the button and in a toast, and keeps the proposals new', async () => {
    await proposal('p1', 'Unseen one');
    world.failCommand = markProposalsSeenClientTaskRoute.path;
    const { user } = openParked();
    await rowOf('Unseen one, not seen');

    await user.click(
      within(await proposedSection()).getByRole('button', { name: 'Mark all seen' }),
    );

    expect(await inPlace("Couldn't mark the proposals as seen.")).toBeVisible();
    const alert = within(await proposedSection()).getByRole('alert');
    expect(alert).toHaveTextContent("Couldn't mark the proposals as seen.");
    expect(alert.querySelector('svg')).not.toBeNull();
    expect(toastOf()).toHaveTextContent("Couldn't mark the proposals as seen.");
    expect(await rowOf('Unseen one, not seen')).toBeVisible();
  });

  it('[web-110] sends only the proposals of the chosen project', async () => {
    const projects = new ProjectsWorld({ session: 'not-required' });
    projects.features = [SEEN, 'projects'];
    await projects.seedProjects([
      { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
      { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
    ]);
    await projects.seed({
      id: 'h1',
      title: 'Home proposal',
      status: 'backlog',
      overrides: { proposed: true },
    });
    await projects.seed({
      id: 'a1',
      title: 'Alpha proposal',
      status: 'backlog',
      overrides: { proposed: true, projectId: PROJECT_ALPHA },
    });
    const { user } = openParked(projects as unknown as TaskWorld);
    await chooseProject(user, 'Alpha');
    await rowOf(/^Alpha proposal/);

    await user.click(
      within(await proposedSection()).getByRole('button', { name: 'Mark all seen' }),
    );

    await waitFor(() => expect(projects.seenCalls).toEqual([['a1']]));
  });

  it('chunks the ids so one request carries at most the contract bound', async () => {
    const ids = Array.from({ length: 450 }, (_, index) => `t${index}`);
    const sent: number[] = [];
    const client = {
      request: async (path: string, init?: { body?: string }) => {
        expect(path).toBe(markProposalsSeenClientTaskRoute.path);
        sent.push((JSON.parse(init?.body ?? '{}') as { ids: string[] }).ids.length);
        return new Response('{}', { headers: { 'content-type': 'application/json' } });
      },
    } as unknown as ServerClient;

    await markSeen(client, ids);

    expect(sent).toEqual([200, 200, 50]);
  });
});

describe('Move to Todo', () => {
  it('[web-110] moves the parked task to Todo', async () => {
    await parked('b1', 'Ready now');
    const { user } = openParked();

    await user.click(
      within(await screen.findByRole('listitem', { name: /Ready now/ })).getByRole('button', {
        name: 'Move to Todo',
      }),
    );

    await waitFor(() => expect(world.moves).toEqual([{ id: 'b1', status: 'todo' }]));
  });
});

describe('Undo', () => {
  const noticeLine = (text: string): Promise<HTMLElement> =>
    screen.findByText(
      (_, element) => element?.tagName === 'LI' && element.textContent?.includes(text) === true,
    );

  it('[web-126] Discard leaves a notice in the row place and Undo reopens the proposal there', async () => {
    await proposal('p1', 'First one');
    await proposal('p2', 'Doomed');
    await proposal('p3', 'Third one');
    const { user } = openParked();

    await user.click(
      within(await rowOf('Doomed, not seen')).getByRole('button', { name: 'Discard' }),
    );

    const line = await noticeLine('Doomed discarded. It is in Closed.');
    const titles = within(await proposedSection())
      .getAllByRole('listitem')
      .map((item) => item.textContent ?? '');
    expect(titles[1]).toContain('Doomed discarded.');

    await user.click(within(line).getByRole('button', { name: 'Undo' }));

    await waitFor(() =>
      expect(world.commandsTo(setClosedClientTaskRoute)).toEqual([
        { id: 'p2', closed: true },
        { id: 'p2', closed: false },
      ]),
    );
    expect(await rowOf('Doomed, not seen')).toBeVisible();
    expect(screen.queryByText(/discarded\./)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(screen.getByRole('region', { name: /^Proposed by agents/ }))
          .getAllByRole('listitem')
          .map((item) => item.getAttribute('aria-label')),
      ).toEqual(['First one, not seen', 'Doomed, not seen', 'Third one, not seen']),
    );
    const restored = await rowOf('Doomed, not seen');
    await waitFor(() =>
      expect(within(restored).getByRole('button', { name: 'Discard' })).toHaveFocus(),
    );
  });

  it('[web-126] Move to Todo leaves a notice and Undo moves the task back between its old neighbours', async () => {
    await parked('b1', 'Above');
    await parked('b2', 'Middle');
    await parked('b3', 'Below');
    const { user } = openParked();

    await user.click(within(await rowOf('Middle')).getByRole('button', { name: 'Move to Todo' }));

    const line = await noticeLine('Middle moved to Todo.');
    await user.click(within(line).getByRole('button', { name: 'Undo' }));

    await waitFor(() =>
      expect(world.moves).toEqual([
        { id: 'b2', status: 'todo' },
        { id: 'b2', status: 'backlog', afterId: 'b1', beforeId: 'b3' },
      ]),
    );
    expect(await rowOf('Middle')).toBeVisible();
    expect(screen.queryByText(/moved to Todo\./)).not.toBeInTheDocument();
  });

  it('[web-126] a second row action replaces the notice', async () => {
    await proposal('p1', 'Gone first');
    await proposal('p2', 'Gone second');
    const { user } = openParked();

    await user.click(
      within(await rowOf('Gone first, not seen')).getByRole('button', { name: 'Discard' }),
    );
    await noticeLine('Gone first discarded.');
    await user.click(
      within(await rowOf('Gone second, not seen')).getByRole('button', { name: 'Discard' }),
    );

    await noticeLine('Gone second discarded.');
    expect(
      screen
        .getAllByRole('listitem')
        .some((item) => item.textContent?.includes('Gone first discarded') === true),
    ).toBe(false);
  });

  it('[web-126] a move by the grip replaces the notice of an earlier action', async () => {
    await parked('b1', 'Above');
    await parked('b2', 'Middle');
    const { user } = openParked();
    await user.click(within(await rowOf('Middle')).getByRole('button', { name: 'Move to Todo' }));
    await noticeLine('Middle moved to Todo.');

    await user.click(await screen.findByRole('button', { name: 'Move Above' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Done' }));

    await waitFor(() => expect(world.moves.at(-1)).toEqual({ id: 'b1', status: 'done' }));
    expect(screen.queryByText(/moved to Todo\./)).not.toBeInTheDocument();
  });

  it('[web-572] Undo by the keyboard brings a row that left the view back with the focus', async () => {
    await parked('b1', 'Above');
    await parked('b2', 'Middle');
    const { user } = openParked();
    await user.click(await screen.findByRole('button', { name: 'Move Above' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Done' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Move Above' })).not.toBeInTheDocument(),
    );
    act(() => screen.getByRole('button', { name: 'Undo' }).focus());

    await user.keyboard('{Enter}');

    await waitFor(() => expect(screen.getByRole('button', { name: 'Move Above' })).toHaveFocus());
  });

  it('[web-126] a failed Undo shows the error in the notice and keeps Undo', async () => {
    await proposal('p1', 'Stuck');
    const { user } = openParked();
    await user.click(
      within(await rowOf('Stuck, not seen')).getByRole('button', { name: 'Discard' }),
    );
    const line = await noticeLine('Stuck discarded.');

    world.failCommand = setClosedClientTaskRoute.path;
    await user.click(within(line).getByRole('button', { name: 'Undo' }));

    const sentence =
      'The task could not be brought back. It is running: wait until it reports back.';
    expect(await within(line).findByRole('alert')).toHaveTextContent(sentence);
    expect(toastOf()).toHaveTextContent(sentence);
    expect(within(line).getByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  it('[web-230] a failed Undo of a move says so in the notice and in a toast', async () => {
    await parked('b1', 'Ready now');
    const { user } = openParked();
    await user.click(
      within(await rowOf('Ready now')).getByRole('button', { name: 'Move to Todo' }),
    );
    const line = await noticeLine('Ready now moved to Todo.');

    world.failCommand = moveClientTaskRoute.path;
    await user.click(within(line).getByRole('button', { name: 'Undo' }));

    expect(await within(line).findByRole('alert')).toHaveTextContent(MOVE_RUNNING);
    expect(toastOf()).toHaveTextContent(MOVE_RUNNING);
  });

  it('[web-126] Start from the dialog leaves a notice whose Undo parks the task', async () => {
    await proposal('p1', 'Reviewed');
    const { user } = openParked();
    await user.click(
      within(await rowOf('Reviewed, not seen')).getByRole('button', { name: 'Start' }),
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Start' }),
    );

    const line = await noticeLine('Reviewed started. It is in Todo.');
    await user.click(within(line).getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(world.moves.at(-1)).toEqual({ id: 'p1', status: 'backlog' }));
    const back = await within(await backlogSection()).findByRole('listitem', { name: /Reviewed/ });
    await waitFor(() =>
      expect(within(back).getByRole('button', { name: 'Move to Todo' })).toHaveFocus(),
    );
  });
});

describe('reorder', () => {
  const seedRows = async (): Promise<void> => {
    await parked('u1', 'Urgent task', { priority: 'urgent' });
    await parked('a1', 'Alpha');
    await parked('b1', 'Bravo');
    await parked('c1', 'Charlie');
  };
  const handle = (title: string) => screen.findByRole('button', { name: `Move ${title}` });

  it('[web-479] every parked row and proposal has a handle named after it', async () => {
    await proposal('p1', 'Proposed');
    await seedRows();
    openParked();

    expect(await handle('Alpha')).toBeVisible();
    expect(screen.getAllByRole('button', { name: /^Move (?!to )/ })).toHaveLength(5);
  });

  describe('with the pointer', () => {
    const ROW_HEIGHT = 56;
    let restore: () => void;

    beforeEach(() => {
      const original = HTMLElement.prototype.getBoundingClientRect;
      HTMLElement.prototype.getBoundingClientRect = function layout(this: HTMLElement): DOMRect {
        const row = this.closest<HTMLElement>("li[data-kind='backlog']");
        if (row === null && this.dataset.drop === 'backlog') return new DOMRect(0, 0, 600, 600);
        if (row === null) return original.call(this);
        const index = [...document.querySelectorAll("li[data-kind='backlog']")].indexOf(row);
        const top = 100 + index * ROW_HEIGHT;
        return {
          x: 0,
          y: top,
          width: 600,
          height: ROW_HEIGHT,
          top,
          left: 0,
          right: 600,
          bottom: top + ROW_HEIGHT,
          toJSON: () => ({}),
        };
      };
      restore = () => {
        HTMLElement.prototype.getBoundingClientRect = original;
      };
    });

    afterEach(() => restore());

    it('[web-029] dragging a handle onto a row of the same priority sends the anchors', async () => {
      await seedRows();
      openParked();
      const alpha = await handle('Alpha');
      const charlie = await rowOf('Charlie');

      await dragCard(alpha, charlie);

      await waitFor(() => expect(world.moves).toHaveLength(1));
      expect(world.moves[0]).toEqual({ id: 'a1', status: 'backlog', afterId: 'c1' });
    });

    it('[web-029] a release right behind the move still lands on the row under the pointer', async () => {
      await seedRows();
      openParked();
      const alpha = await handle('Alpha');
      const charlie = await rowOf('Charlie');

      await dragCard(alpha, charlie, { atOnce: true });

      await waitFor(() => expect(world.moves).toHaveLength(1));
      expect(world.moves[0]).toEqual({ id: 'a1', status: 'backlog', afterId: 'c1' });
    });

    it('[web-509] dropping onto a row of a higher priority raises the dragged one', async () => {
      await seedRows();
      openParked();
      const alpha = await handle('Alpha');
      const urgent = await rowOf('Urgent task');

      await dragCard(alpha, urgent, { at: 'top' });

      await waitFor(() =>
        expect(world.moves).toEqual([{ id: 'a1', status: 'backlog', beforeId: 'u1' }]),
      );
      await waitFor(() =>
        expect(document.querySelector('.rumo-toasts')).toHaveTextContent(
          'Alpha is 1 of 4 in Backlog, now Urgent.',
        ),
      );
    });
  });

  it('[web-029] Space, arrow down, Space moves the row one place down and announces it', async () => {
    await seedRows();
    const { user } = openParked();
    (await handle('Alpha')).focus();

    await user.keyboard(' ');
    await user.keyboard('{ArrowDown}');
    expect(screen.getByText('Backlog: 3 of 4 · stays Normal.')).toBeInTheDocument();
    await user.keyboard(' ');

    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(world.moves[0]).toEqual({
      id: 'a1',
      status: 'backlog',
      afterId: 'b1',
      beforeId: 'c1',
    });
    const titles = within(await backlogSection())
      .getAllByRole('link')
      .map((link) => link.textContent);
    await waitFor(() => expect(titles).toEqual(['Urgent task', 'Bravo', 'Alpha', 'Charlie']));
  });

  it('[web-230] [web-347] a refused reorder says so with an icon under the row and in a toast', async () => {
    await seedRows();
    world.failCommand = moveClientTaskRoute.path;
    const { user } = openParked();
    (await handle('Alpha')).focus();

    await user.keyboard(' ');
    await user.keyboard('{ArrowDown}');
    await user.keyboard(' ');

    const row = await rowOf('Alpha');
    expect(await within(row).findByText(REORDER_RUNNING)).toBeVisible();
    expect(within(row).getByRole('alert').querySelector('svg')).not.toBeNull();
    expect(toastOf()).toHaveTextContent(REORDER_RUNNING);
  });

  it('[web-029] moving the last row of a priority up sends only its lower neighbour', async () => {
    await seedRows();
    const { user } = openParked();
    (await handle('Bravo')).focus();

    await user.keyboard(' {ArrowUp} ');

    await waitFor(() => expect(world.moves).toHaveLength(1));
    expect(world.moves[0]).toEqual({
      id: 'b1',
      status: 'backlog',
      afterId: 'u1',
      beforeId: 'a1',
    });
  });

  it('[web-029] Escape puts the row back and sends nothing', async () => {
    await seedRows();
    const { user } = openParked();
    (await handle('Alpha')).focus();

    await user.keyboard(' {ArrowDown}{Escape}');

    expect(screen.getByText('Move cancelled. Alpha is where it was.')).toBeInTheDocument();
    expect(world.moves).toHaveLength(0);
  });

  it('[web-571] left and right say that a row only changes place inside its group', async () => {
    await seedRows();
    const { user } = openParked();
    (await handle('Alpha')).focus();

    await user.keyboard(' {ArrowRight}');

    expect(screen.getByText('Here a row only changes place inside Backlog.')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(world.moves).toHaveLength(0);
  });

  it('[web-570] the handle opens the same menu as a card of the board', async () => {
    await seedRows();
    const { user } = openParked();

    await user.click(await handle('Alpha'));
    await user.click(await screen.findByRole('menuitem', { name: 'Todo' }));

    await waitFor(() => expect(world.moves).toEqual([{ id: 'a1', status: 'todo' }]));
  });

  it('[web-029] a row moved past one of another priority says so and takes it', async () => {
    await seedRows();
    const { user } = openParked();
    (await handle('Urgent task')).focus();

    await user.keyboard(' {ArrowDown}');
    expect(screen.getByText('Backlog: 2 of 4 · becomes Normal.')).toBeInTheDocument();
    await user.keyboard(' ');

    await waitFor(() =>
      expect(world.moves).toEqual([{ id: 'u1', status: 'backlog', afterId: 'a1', beforeId: 'b1' }]),
    );
  });
});

describe('a lifted row that stops being movable', () => {
  const RUNNING = "Couldn't move Alpha. It is running: wait until it reports back.";
  const lift = async (): Promise<void> => {
    await world.seed({ id: 'a1', title: 'Alpha', status: 'todo' });
    vi.stubGlobal('fetch', world.fetch);
    const { user } = renderApp({ path: '/list', check: world.check, clock: frozenClock });
    (await screen.findByRole('button', { name: 'Move Alpha' })).focus();
    await user.keyboard(' ');
  };
  const takenByAWorker = async (): Promise<void> => {
    world.tasks.find((task) => task.id === 'a1')!.status = 'running';
    await act(async () => world.push('changed'));
  };

  it('[web-572] cannot be moved once it reaches a group whose rows have no grip', async () => {
    await lift();

    world.tasks.find((task) => task.id === 'a1')!.status = 'needs-me';
    await act(async () => world.push('changed'));

    expect(
      await screen.findByText("Couldn't move Alpha. It is now in Needs me.", {
        selector: '.rumo-toasts *',
      }),
    ).toBeInTheDocument();
    expect(document.querySelector('.rumo-key-hint')).toBeNull();
    expect(world.moves).toHaveLength(0);
  });

  it('[web-572] is let go by the keyboard with the reason a card of the board gives', async () => {
    await lift();

    await takenByAWorker();

    expect(await screen.findByText(RUNNING, { selector: '.rumo-toasts *' })).toBeInTheDocument();
    expect(document.querySelector('.rumo-key-hint')).toBeNull();
  });

  it('[web-509] is let go by the pointer with the same reason', async () => {
    await world.seed({ id: 'a1', title: 'Alpha', status: 'todo' });
    vi.stubGlobal('fetch', world.fetch);
    renderApp({ path: '/list', check: world.check, clock: frozenClock });
    const grip = await screen.findByRole('button', { name: 'Move Alpha' });
    fireEvent.pointerDown(grip, { clientX: 10, clientY: 10, button: 0, isPrimary: true });
    fireEvent.pointerMove(grip, { clientX: 10, clientY: 40, buttons: 1, isPrimary: true });

    await takenByAWorker();

    expect(await screen.findByText(RUNNING, { selector: '.rumo-toasts *' })).toBeInTheDocument();
  });
});

describe('several servers', () => {
  it('[web-110] opening a proposal of a server that is not the active one opens it there and marks it seen there', async () => {
    const a = new TaskWorld({ session: 'not-required' });
    a.features = [SEEN];
    await a.seed({
      id: 'ap1',
      title: 'A proposal',
      status: 'backlog',
      overrides: { proposed: true, createdBy: 'agent' },
    });
    const b = new TaskWorld({ session: 'not-required' });
    b.features = [SEEN];
    await b.seed({
      id: 'bp1',
      title: 'B proposal',
      status: 'backlog',
      overrides: { proposed: true, createdBy: 'agent' },
    });
    const registry = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
    const added = await registry.add({ name: 'Server B', address: B_ORIGIN });
    if (!added.ok) throw new Error('the server was not added');
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL, init?: RequestInit) =>
        (new URL(String(input), PAGE_ORIGIN).origin === B_ORIGIN ? b : a).fetch(input, init),
      ),
    );
    const check: ConnectionCheck = async (server, transport) =>
      (server.id === added.entry.id ? b : a).check(server, transport);
    const { user } = renderApp({
      path: PARKED,
      registry,
      check,
      inspectKeys: alreadyUnlocked,
      clock: frozenClock,
    });

    await user.click(await screen.findByRole('link', { name: 'B proposal' }));

    expect(await screen.findByRole('heading', { name: 'B proposal' })).toBeInTheDocument();
    await waitFor(() => expect(b.seenCalls).toEqual([['bp1']]));
    expect(a.seenCalls).toEqual([]);
  });
});
