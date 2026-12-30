import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  answerClientTaskRoute,
  doneClientTaskRoute,
  getClientTaskRoute,
  listClientTasksRoute,
  moveClientTaskRoute,
  replyClientTaskRoute,
  sendClientTaskRoute,
  stopClientTaskRoute,
} from '@rumo/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POLL_MS } from '../src/tasks/task-list.js';
import { dragCard, settleAfterDrag } from './board-drag.js';
import { frozenClock, isoAt, minutes } from './board-world.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import { chooseEpic, chooseProject } from './scope.js';
import { silentServer } from './silent-server.js';
import { media } from './setup.js';
import { openTwoServers } from './two-servers.js';

const EPIC = '22222222-2222-4222-8222-222222222222';
const QUESTIONS = [
  {
    header: 'Colour',
    question: 'Which colour?',
    options: [{ label: 'Red' }, { label: 'Blue' }],
  },
];

let world: ProjectsWorld;
let held: { path: string; until: Promise<void> } | null;

const holdResponses = (path: string): (() => void) => {
  let release = (): void => undefined;
  held = { path, until: new Promise<void>((resolve) => (release = resolve)) };
  return () => {
    held = null;
    release();
  };
};

const openList = (path = '/list?status=needs-me,todo') => {
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const gate = held;
    const answer = await world.fetch(input, init);
    if (gate !== null && new URL(String(input), 'http://localhost').pathname === gate.path) {
      await gate.until;
    }
    return answer;
  });
  return renderApp({ path, check: world.check, clock: frozenClock });
};

const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const poll = () => advance(POLL_MS);

const row = (title: string): Promise<HTMLElement> => screen.findByRole('listitem', { name: title });
const group = (name: string): HTMLElement =>
  screen.getByRole('region', { name: new RegExp(`^${name} \\d+$`) });
const rowsOfGroup = (name: string): (string | null)[] =>
  within(group(name))
    .queryAllByRole('listitem')
    .filter((item) => item.hasAttribute('aria-label'))
    .map((item) => item.getAttribute('aria-label'));
const answerButton = async (title: string): Promise<HTMLElement> =>
  within(await row(title)).getByRole('button', { name: /^(Answer|Reply)$/ });
const titleLink = (title: string): HTMLElement => screen.getByRole('link', { name: title });
const panelOf = (title: string): HTMLElement =>
  screen.getByRole('region', { name: `Answer ${title}` });
const panels = (): HTMLElement[] => screen.queryAllByRole('region', { name: /^Answer / });
const replyBox = (): Promise<HTMLTextAreaElement> =>
  screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Reply' });
const taskReads = (): string[] =>
  world.requests.filter((request) => request.startsWith(`GET ${getClientTaskRoute.path}`));
const notice = (): HTMLElement | null => document.querySelector('.rumo-list-notice');
const submitBlue = async (user: ReturnType<typeof renderApp>['user']): Promise<void> => {
  await open(user, 'Pick a colour');
  await user.click(await screen.findByRole('radio', { name: /Blue/ }));
  await user.click(screen.getByRole('button', { name: 'Submit answer' }));
};
const blur = (): void => act(() => (document.activeElement as HTMLElement).blur());

const changeTask = (id: string, change: Record<string, unknown>): void => {
  const task = world.tasks.find((candidate) => candidate.id === id);
  if (task === undefined) throw new Error(`no task ${id}`);
  Object.assign(task, { openQuestion: false }, change);
};

const seedRows = async (): Promise<void> => {
  await world.seed({
    id: 't1',
    title: 'Pick a colour',
    status: 'needs-me',
    overrides: { openQuestion: true },
  });
  await world.seedNotes('t1', [
    { id: 'q1', author: 'agent', kind: 'question', body: 'Asked', questions: QUESTIONS },
  ]);
  await world.seed({ id: 't2', title: 'Check the copy', status: 'needs-me' });
  await world.seedNotes('t2', [{ id: 'n2', author: 'agent', body: 'Done, have a look.' }]);
  await world.seed({ id: 't3', title: 'Queued', status: 'todo' });
  await world.seed({ id: 't4', title: 'Also queued', status: 'todo' });
};

const open = async (user: ReturnType<typeof renderApp>['user'], title: string) => {
  await user.click(await answerButton(title));
  return replyBox();
};

const scrolledRows = (): HTMLElement[] => {
  const scrolled: HTMLElement[] = [];
  vi.spyOn(window.HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (
    this: HTMLElement,
  ) {
    scrolled.push(this);
  });
  return scrolled;
};

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  held = null;
  media.phone = false;
  world = new ProjectsWorld({ session: 'not-required' });
  world.eventsStatus = 500;
  await seedRows();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('opening a row of Needs me', () => {
  it('[web-590] reads one task only, on opening, and no longer once it is closed', async () => {
    const { user } = openList();
    const button = await answerButton('Pick a colour');
    expect(button).toHaveAccessibleName('Answer');
    expect(await answerButton('Check the copy')).toHaveAccessibleName('Reply');
    expect(within(await row('Queued')).queryByRole('button', { name: 'Reply' })).toBeNull();
    await poll();
    expect(taskReads()).toEqual([]);

    await user.click(button);

    await screen.findByRole('radio', { name: /Red/ });
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(panelOf('Pick a colour')).toHaveAttribute(
      'id',
      button.getAttribute('aria-controls') ?? '',
    );
    expect(taskReads().every((request) => request.includes('id=t1'))).toBe(true);

    await user.click(button);
    expect(panels()).toEqual([]);
    const reads = taskReads().length;
    await poll();
    expect(taskReads()).toHaveLength(reads);
  });

  it('[web-590] keeps the last message in the row while it is open', async () => {
    await world.seed({ id: 't6', title: 'Name it', status: 'needs-me', note: 'Two names left.' });
    await world.seedNotes('t6', [{ id: 'n6', author: 'agent', body: 'Rumo or Leme.' }]);
    const { user } = openList();

    await open(user, 'Name it');

    expect(within(await row('Name it')).getByText('Two names left.')).toBeVisible();
  });

  it('[web-590] closes the open row for another, and keeps its text for later', async () => {
    const { user } = openList();
    await user.type(await open(user, 'Pick a colour'), 'half an answer');

    await user.click(await answerButton('Check the copy'));

    expect(await screen.findByText('Done, have a look.')).toBeInTheDocument();
    expect(panels()).toHaveLength(1);
    await advance(600);
    expect(await open(user, 'Pick a colour')).toHaveValue('half an answer');
  });

  it('[web-597] opens the task page from Open task, with the List behind it', async () => {
    const { user, router } = openList();
    await open(user, 'Check the copy');

    await user.click(screen.getByRole('link', { name: 'Open task' }));

    expect(router.state.location.pathname).toBe('/tasks/t2');
    expect(router.state.location.state).toEqual({ listSearch: '?status=needs-me,todo' });
  });

  it('[web-598] closes on Esc from the field and from its button, focus on the button', async () => {
    const { user } = openList();
    await user.click(await open(user, 'Check the copy'));

    await user.keyboard('{Escape}');

    expect(panels()).toEqual([]);
    expect(await answerButton('Check the copy')).toHaveFocus();

    await user.keyboard('{Enter}');
    await replyBox();
    await user.keyboard('{Escape}');
    expect(panels()).toEqual([]);
  });

  it('[web-593] says why the run failed in the panel only', async () => {
    const text = 'Taken back from buildbox: no sign of life for 20 minutes.';
    world.features = ['server-note-text'];
    await world.seed({
      id: 't5',
      title: 'Broke',
      status: 'needs-me',
      overrides: {
        lastNote: {
          createdAt: isoAt(-minutes(5)),
          preview: null,
          author: 'server',
          kind: 'event',
          serverText: text,
        },
      },
    });
    await world.seedNotes('t5', [
      { id: 'e1', author: 'system', kind: 'event', body: text, by: 'buildbox' },
    ]);
    const { user } = openList();
    const broke = await screen.findByRole('listitem', { name: /^Broke/ });
    expect(broke).toHaveTextContent(/Run failed:.*Taken back from buildbox/);

    await user.click(within(broke).getByRole('button', { name: 'Reply' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Taken back from buildbox');
    expect(broke.textContent.match(/Taken back from buildbox/g)).toHaveLength(1);
  });
});

describe('the List around the open row', () => {
  it('[web-596] keeps the text, the cursor and the focus through a refresh that reorders', async () => {
    const { user } = openList();
    const box = await open(user, 'Check the copy');
    await user.type(box, 'almost there');
    box.setSelectionRange(3, 5);
    world.tasks.reverse();

    await poll();

    await waitFor(() =>
      expect(rowsOfGroup('Needs me')).toEqual(['Check the copy', 'Pick a colour']),
    );
    expect(await replyBox()).toBe(box);
    expect(box).toHaveValue('almost there');
    expect(box).toHaveFocus();
    expect([box.selectionStart, box.selectionEnd]).toEqual([3, 5]);
  });

  it('[web-596] opens again from the draft after a chip hid its group', async () => {
    const { user, router } = openList();
    await user.type(await open(user, 'Check the copy'), 'still here');

    await act(() => router.navigate('/list?status=todo'));
    expect(panels()).toEqual([]);
    await act(() => router.navigate('/list?status=needs-me,todo'));

    expect(await replyBox()).toHaveValue('still here');
  });

  it('[web-603] takes the keys typed in the panel as text, never as a move', async () => {
    const { user } = openList();
    const box = await open(user, 'Check the copy');

    await user.type(box, 'a b{ArrowUp}{ArrowDown}{Enter}c ');
    await user.keyboard('{Escape}');

    expect(world.moves).toEqual([]);
    expect(document.querySelector('.rumo-key-hint')).toBeNull();
    expect(within(await row('Check the copy')).queryByRole('button', { name: /^Move/ })).toBeNull();
    expect(await open(user, 'Check the copy')).toHaveValue('a b\nc ');
  });

  it('[web-603] keeps the panel and its text while another row is dragged', async () => {
    const { user } = openList();
    const box = await open(user, 'Check the copy');
    await user.type(box, 'mid sentence');

    const grip = screen.getByRole('button', { name: 'Move Queued' });
    await dragCard(grip, await row('Also queued'));
    await settleAfterDrag();

    expect(await replyBox()).toBe(box);
    expect(box).toHaveValue('mid sentence');
    expect(panels()).toHaveLength(1);
  });
});

describe('an open row whose task moves for another reason', () => {
  const inUse = [
    [
      'unsent text',
      async (user: ReturnType<typeof renderApp>['user']) => {
        await user.type(await replyBox(), 'not sent yet');
        blur();
      },
    ],
    [
      'an unsent pick',
      async (user: ReturnType<typeof renderApp>['user']) => {
        await user.click(await screen.findByRole('radio', { name: /Blue/ }));
        blur();
      },
    ],
    ['the focus', async () => act(async () => (await replyBox()).focus())],
  ] as const;

  it.each(inUse)('[web-601] stays open in Needs me while it holds %s', async (_name, use) => {
    const { user } = openList();
    await open(user, 'Pick a colour');
    await screen.findByRole('radio', { name: /Blue/ });
    await use(user);
    const box = await replyBox();
    const text = box.value;
    const focused = document.activeElement;
    changeTask('t1', { status: 'todo' });

    await poll();
    await poll();

    await waitFor(() => expect(group('Needs me')).toHaveAccessibleName('Needs me 1'));
    expect(rowsOfGroup('Needs me')).toEqual(['Pick a colour', 'Check the copy']);
    expect(rowsOfGroup('Todo')).toEqual(['Queued', 'Also queued']);
    expect(group('Todo')).toHaveAccessibleName('Todo 3');
    expect(await replyBox()).toBe(box);
    expect(box).toHaveValue(text);
    expect(document.activeElement).toBe(focused);
  });

  it('[web-601] keeps a pick when the task is read before the List says it moved', async () => {
    const { user } = openList();
    await open(user, 'Pick a colour');
    await user.click(await screen.findByRole('radio', { name: /Blue/ }));
    blur();
    const release = holdResponses(listClientTasksRoute.path);
    changeTask('t1', { status: 'todo' });
    await poll();
    await waitFor(() => expect(screen.queryByRole('radio')).toBeNull());

    release();

    await waitFor(() => expect(group('Needs me')).toHaveAccessibleName('Needs me 1'));
    expect(rowsOfGroup('Needs me')).toEqual(['Pick a colour', 'Check the copy']);
    expect(panels()).toHaveLength(1);
  });

  const movedWhileReading = async (): Promise<() => void> => {
    const release = holdResponses(listClientTasksRoute.path);
    changeTask('t1', { status: 'todo' });
    await poll();
    await waitFor(() => expect(screen.queryByRole('radio')).toBeNull());
    return release;
  };
  const askWith = async (options: object[]): Promise<void> => {
    await world.seedNotes('t1', [
      {
        id: 'q1',
        author: 'agent',
        kind: 'question',
        body: 'Asked',
        questions: [{ header: 'Colour', question: 'Which colour?', options }],
      },
    ]);
    changeTask('t1', { openQuestion: true });
  };

  it('[web-601] holds a pick made with a number key', async () => {
    const { user } = openList();
    await open(user, 'Pick a colour');
    act(() => screen.getByRole('radio', { name: /Red/ }).focus());
    await user.keyboard('2');
    expect(screen.getByRole('radio', { name: /Blue/ })).toBeChecked();
    blur();

    (await movedWhileReading())();

    await waitFor(() => expect(group('Needs me')).toHaveAccessibleName('Needs me 1'));
    expect(panels()).toHaveLength(1);
  });

  it('[web-601] does not hold a recommended option the owner never touched', async () => {
    await askWith([{ label: 'Red', recommended: true }, { label: 'Blue' }]);
    const { user } = openList();
    await open(user, 'Pick a colour');
    expect(await screen.findByRole('radio', { name: /Red/ })).toBeChecked();
    blur();

    holdResponses(getClientTaskRoute.path);
    changeTask('t1', { status: 'todo' });
    await poll();

    await waitFor(() => expect(panels()).toEqual([]));
    expect(rowsOfGroup('Todo')).toContain('Pick a colour');
  });

  it('[web-601] does not hold a pick the owner took back', async () => {
    const { user } = openList();
    await open(user, 'Pick a colour');
    const blue = await screen.findByRole('radio', { name: /Blue/ });
    await user.click(blue);
    await user.click(blue);
    expect(blue).not.toBeChecked();
    blur();

    (await movedWhileReading())();

    await waitFor(() => expect(panels()).toEqual([]));
  });

  it('[web-604] does not hold a row whose message was only opened', async () => {
    vi.spyOn(window.HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(400);
    const { user } = openList();
    await open(user, 'Check the copy');
    await world.seedNotes('t1', [
      { id: 'm1', author: 'agent', body: 'Before the question' },
      { id: 'q1', author: 'agent', kind: 'question', body: 'Asked', questions: QUESTIONS },
    ]);
    changeTask('t1', { openQuestion: true });
    await advance(600);
    await open(user, 'Pick a colour');
    await user.click(await screen.findByRole('button', { name: 'Show full message' }));
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveFocus();
    changeTask('t1', { status: 'todo' });

    await poll();

    await waitFor(() => expect(panels()).toEqual([]));
  });

  it('[web-601] says where a held task moved, until the row is closed', async () => {
    const { user } = openList();
    await user.type(await open(user, 'Check the copy'), 'typing');
    expect(screen.queryByText(/This task moved/)).toBeNull();
    changeTask('t2', { status: 'todo' });

    await poll();

    await waitFor(() =>
      expect(panelOf('Check the copy')).toHaveTextContent(
        'This task moved to Todo. It stays here until you send or close it.',
      ),
    );
    await user.click(await answerButton('Check the copy'));
    expect(screen.queryByText(/This task moved/)).toBeNull();
  });

  it.each([
    ['closed, with the Closed group shown', '/list', 'This task moved to Closed.'],
    ['closed, in no list the page reads', '/list?status=needs-me', 'This task moved to Closed.'],
  ])('[web-601] says so for a task %s', async (_name, path, line) => {
    const { user } = openList(path);
    await user.type(await open(user, 'Check the copy'), 'typing');
    changeTask('t2', { closed: true });

    await poll();
    await poll();

    await waitFor(() => expect(panelOf('Check the copy')).toHaveTextContent(line));
  });

  it('[web-601] says that a task in no list left the List', async () => {
    const { user } = openList();
    await user.type(await open(user, 'Check the copy'), 'typing');
    holdResponses(getClientTaskRoute.path);
    world.tasks.splice(
      world.tasks.findIndex((task) => task.id === 't2'),
      1,
    );

    await poll();

    await waitFor(() =>
      expect(panelOf('Check the copy')).toHaveTextContent(
        'This task left the List. It stays here until you close it.',
      ),
    );
  });

  it('[web-590] names the panel on the open button only, with its caret', async () => {
    const { user } = openList();
    const button = await answerButton('Check the copy');
    const other = await answerButton('Pick a colour');
    const caret = (of: HTMLElement): string =>
      [...of.querySelectorAll('svg')].at(-1)?.innerHTML ?? '';
    const closed = caret(button);
    expect(closed).toBe(caret(other));
    expect(button).not.toHaveAttribute('aria-controls');

    await user.click(button);

    expect(caret(button)).not.toBe(closed);
    expect(caret(other)).toBe(closed);
    expect(button).toHaveAttribute('aria-controls', panelOf('Check the copy').id);
    expect(await answerButton('Pick a colour')).not.toHaveAttribute('aria-controls');
  });

  const refusedWith = async (
    user: ReturnType<typeof renderApp>['user'],
    meanwhile: () => void,
  ): Promise<HTMLElement> => {
    await user.type(await open(user, 'Check the copy'), 'carry on');
    world.failCommand = replyClientTaskRoute.path;
    const release = holdResponses(replyClientTaskRoute.path);
    const send = screen.getByRole('button', { name: 'Send & continue' });
    await user.click(send);
    await waitFor(() => expect(send).toBeDisabled());
    // A browser drops the focus of a button that becomes disabled.
    blur();
    meanwhile();
    release();
    await screen.findAllByRole('alert');
    return send;
  };

  it('[web-605] gives the focus back to the button of a refused command', async () => {
    const { user } = openList();

    const send = await refusedWith(user, () => undefined);

    await waitFor(() => expect(send).toHaveFocus());
    await user.keyboard('{Escape}');
    expect(panels()).toEqual([]);
  });

  it('[web-605] leaves the focus where the owner put it meanwhile', async () => {
    const { user } = openList();
    let elsewhere: HTMLElement | null = null;

    await refusedWith(user, () => {
      elsewhere = titleLink('Queued');
      act(() => elsewhere?.focus());
    });

    await advance(100);
    expect(elsewhere).toHaveFocus();
  });

  it('[web-601] closes a row nothing uses, and leaves focus where it is', async () => {
    const { user } = openList();
    await open(user, 'Pick a colour');
    const elsewhere = titleLink('Queued');
    act(() => elsewhere.focus());
    changeTask('t1', { status: 'todo' });

    await poll();

    await waitFor(() => expect(panels()).toEqual([]));
    expect(rowsOfGroup('Todo')).toContain('Pick a colour');
    expect(elsewhere).toHaveFocus();
  });

  it('[web-601] goes to its group once closed, the text left as a draft', async () => {
    const { user } = openList('/list?status=needs-me,waiting');
    await user.type(await open(user, 'Check the copy'), 'for later');
    changeTask('t2', { status: 'waiting' });
    await poll();
    await waitFor(() => expect(group('Needs me')).toHaveAccessibleName('Needs me 1'));
    expect(group('Waiting')).toHaveAccessibleName('Waiting 1');
    expect(group('Waiting').querySelector('.rumo-empty-box')).toBeNull();

    await user.click(await answerButton('Check the copy'));

    expect(panels()).toEqual([]);
    expect(rowsOfGroup('Needs me')).toEqual(['Pick a colour']);
    expect(titleLink('Pick a colour')).toBeInTheDocument();
    changeTask('t2', { status: 'needs-me' });
    await poll();
    await advance(600);
    expect(await open(user, 'Check the copy')).toHaveValue('for later');
  });

  it('[web-601] is not replaced by "Nothing needs you" when its task is closed', async () => {
    changeTask('t2', { status: 'todo' });
    const { user } = openList('/list?status=needs-me');
    const box = await open(user, 'Pick a colour');
    await user.type(box, 'wait');
    changeTask('t1', { closed: true });

    await poll();

    await waitFor(() => expect(group('Needs me')).toHaveAccessibleName('Needs me 0'));
    expect(screen.queryByText('Nothing needs you.')).toBeNull();
    expect(rowsOfGroup('Needs me')).toEqual(['Pick a colour']);
    expect(await replyBox()).toBe(box);

    await user.click(await answerButton('Pick a colour'));
    expect(screen.getByRole('heading', { name: 'Nothing needs you.' })).toHaveFocus();
  });

  it('[web-601] drops the held row with a chip that hides Needs me', async () => {
    const { user, router } = openList();
    await user.type(await open(user, 'Check the copy'), 'typing');
    changeTask('t2', { status: 'todo' });
    await poll();
    await waitFor(() => expect(group('Needs me')).toHaveAccessibleName('Needs me 1'));

    await act(() => router.navigate('/list?status=todo'));

    await waitFor(() => expect(rowsOfGroup('Todo')).toContain('Check the copy'));
    expect(panels()).toEqual([]);
  });

  it('[web-601] does not hold the row of a project the owner has left', async () => {
    world.features = ['projects'];
    await world.seedProjects([
      { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
      { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
    ]);
    const { user } = openList();
    await user.type(await open(user, 'Check the copy'), 'typing');

    await chooseProject(user, 'Alpha');

    await waitFor(() => expect(panels()).toEqual([]));
    expect(screen.queryByRole('listitem', { name: 'Check the copy' })).toBeNull();
  });

  it('[web-601] does not hold the row of an epic the owner has left', async () => {
    world.features = ['projects', 'epics'];
    await world.seedProjects([
      { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
      { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
    ]);
    world.epicRows.push({
      id: EPIC,
      projectId: PROJECT_ALPHA,
      name: 'Launch',
      icon: null,
      closed: false,
    });
    changeTask('t2', { projectId: PROJECT_ALPHA });
    changeTask('t3', { projectId: PROJECT_ALPHA, epicId: EPIC });
    const { user } = openList();
    await chooseProject(user, 'Alpha');
    await user.type(await open(user, 'Check the copy'), 'typing');

    await chooseEpic(user, 'Launch');

    await waitFor(() => expect(panels()).toEqual([]));
    expect(screen.queryByRole('listitem', { name: 'Check the copy' })).toBeNull();
  });

  it('[web-603] is not liftable, and the other rows of its new group move as drawn', async () => {
    const { user } = openList();
    await user.type(await open(user, 'Check the copy'), 'typing');
    world.tasks.unshift(...world.tasks.splice(1, 1));
    changeTask('t2', { status: 'todo' });
    await poll();
    await waitFor(() => expect(group('Needs me')).toHaveAccessibleName('Needs me 1'));

    const held = await row('Check the copy');
    expect(within(held).queryByRole('button', { name: /^Move/ })).toBeNull();
    act(() => titleLink('Check the copy').focus());
    await user.keyboard(' {ArrowUp} ');
    expect(world.moves).toEqual([]);

    act(() => titleLink('Also queued').focus());
    await user.keyboard(' {ArrowUp}');
    expect(screen.getByText(/Todo: 1 of 2/)).toBeInTheDocument();
    await user.keyboard(' ');

    await waitFor(() =>
      expect(world.commandsTo(moveClientTaskRoute).length + world.moves.length).toBe(1),
    );
    expect(world.moves).toEqual([{ id: 't4', status: 'todo', beforeId: 't3' }]);
  });
});

describe('a row the owner answered', () => {
  it('[web-600] leaves although the box took the focus back, to the next title', async () => {
    const { user } = openList();
    await open(user, 'Pick a colour');
    await user.click(await screen.findByRole('radio', { name: /Blue/ }));
    await user.type(await replyBox(), 'and quickly');
    const release = holdResponses(listClientTasksRoute.path);

    await user.click(screen.getByRole('button', { name: 'Submit answer' }));

    await waitFor(async () => expect(await replyBox()).toHaveFocus());
    expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(1);
    release();
    await waitFor(() => expect(rowsOfGroup('Needs me')).toEqual(['Check the copy']));
    expect(panels()).toEqual([]);
    expect(titleLink('Check the copy')).toHaveFocus();
    expect(notice()).toHaveTextContent('Pick a colour moved to Todo.');
  });

  it('[web-600] leaves when the List refreshes before the command answers', async () => {
    const { user } = openList();
    await user.type(await open(user, 'Check the copy'), 'carry on');
    const release = holdResponses(replyClientTaskRoute.path);
    await user.click(screen.getByRole('button', { name: 'Send & continue' }));
    await waitFor(() => expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1));

    await poll();
    await waitFor(() => expect(group('Needs me')).toHaveAccessibleName('Needs me 1'));
    expect(rowsOfGroup('Needs me')).toEqual(['Pick a colour', 'Check the copy']);
    release();

    await waitFor(() => expect(rowsOfGroup('Needs me')).toEqual(['Pick a colour']));
    expect(panels()).toEqual([]);
    expect(notice()).toHaveTextContent('Check the copy moved to Todo.');
  });

  it('[web-600] leaves after Mark done, to the heading when it was the last', async () => {
    changeTask('t1', { status: 'todo' });
    const { user } = openList();
    await open(user, 'Check the copy');

    await user.click(screen.getByRole('button', { name: 'Mark done' }));

    await waitFor(() => expect(panels()).toEqual([]));
    expect(world.doneIds).toEqual(['t2']);
    expect(screen.getByRole('heading', { name: 'Needs me' })).toHaveFocus();
    expect(world.commandsTo(doneClientTaskRoute)).toEqual([]);
  });

  it('[web-600] ignores a pointer click on a row for half a second, and no key', async () => {
    const { user, router } = openList();
    await open(user, 'Pick a colour');
    changeTask('t1', { status: 'todo' });
    blur();
    await poll();
    await waitFor(() => expect(panels()).toEqual([]));

    fireEvent.click(titleLink('Check the copy'), { detail: 1 });
    fireEvent.click(await row('Check the copy'), { detail: 1 });
    expect(router.state.location.pathname).toBe('/list');

    await advance(600);
    await user.click(titleLink('Check the copy'));
    expect(router.state.location.pathname).toBe('/tasks/t2');
  });

  it('[web-600] stays open after a comment, and is held if the task then moves', async () => {
    const { user } = openList();
    await user.type(await open(user, 'Check the copy'), 'a note');
    await user.click(screen.getByRole('button', { name: 'Comment' }));
    await waitFor(async () => expect(await replyBox()).toHaveValue(''));
    await waitFor(async () => expect(await replyBox()).toHaveFocus());
    changeTask('t2', { status: 'todo' });

    await poll();

    await waitFor(() => expect(group('Needs me')).toHaveAccessibleName('Needs me 1'));
    expect(rowsOfGroup('Needs me')).toContain('Check the copy');
    expect(notice()).toBeNull();
  });

  it('[web-601] is held again once new text is typed in a row that did not leave', async () => {
    const { user } = openList();
    await user.type(await open(user, 'Check the copy'), 'carry on');
    const release = holdResponses(replyClientTaskRoute.path);
    await user.click(screen.getByRole('button', { name: 'Send & continue' }));
    await waitFor(() => expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1));
    changeTask('t2', { status: 'needs-me' });
    release();
    await waitFor(async () => expect(await replyBox()).toHaveValue(''));
    await user.type(await replyBox(), 'one more thing');
    changeTask('t2', { status: 'waiting' });

    await poll();

    await waitFor(() => expect(group('Needs me')).toHaveAccessibleName('Needs me 1'));
    expect(await replyBox()).toHaveValue('one more thing');
  });
});

describe('the open row of a server that stops answering', () => {
  it('[web-599] stays open with its text and moves nothing while its server is silent and after', async () => {
    const scrolled = scrolledRows();
    const { user, b } = await openTwoServers(
      '/list?status=needs-me',
      { id: 'b1', title: 'On B', status: 'needs-me' },
      async (_a, other) => {
        other.eventsStatus = 500;
      },
    );
    const server = silentServer({ check: b.check, fetch: b.fetch });
    vi.spyOn(b, 'check').mockImplementation(server.check);
    const box = await open(user, 'On B');
    await user.type(box, 'for B');
    const rows = () => scrolled.filter((element) => element.matches('.rumo-list-row')).length;
    expect(rows()).toBe(1);

    await server.fallSilent();
    expect(screen.getByText('Server B is not answering. Rumo retries on its own.')).toBeVisible();
    expect(await replyBox()).toBe(box);

    await server.answerAgain();
    expect(await replyBox()).toBe(box);
    expect(box).toHaveValue('for B');
    expect(rows()).toBe(1);
  });
});

describe('the notice for a task answered from its row', () => {
  it('[web-609] stands where the row was, with a link to the task and no Undo', async () => {
    const { user, router } = openList();

    await submitBlue(user);

    await waitFor(() => expect(notice()).toHaveTextContent('Pick a colour moved to Todo.'));
    expect(notice()?.nextElementSibling).toHaveAccessibleName('Check the copy');
    expect(within(notice()!).queryByRole('button')).toBeNull();
    expect(titleLink('Check the copy')).toHaveFocus();

    const link = within(notice()!).getByRole('link', { name: 'Pick a colour' });
    fireEvent.click(link, { detail: 1 });
    expect(router.state.location.pathname).toBe('/list');
    await advance(600);
    await user.click(link);
    expect(router.state.location.pathname).toBe('/tasks/t1');
  });

  it('[web-609] opens the next question, with its title focused and the notice kept', async () => {
    await world.seed({
      id: 't5',
      title: 'Pick a size',
      status: 'needs-me',
      overrides: { openQuestion: true },
    });
    await world.seedNotes('t5', [
      { id: 'q5', author: 'agent', kind: 'question', body: 'Asked', questions: QUESTIONS },
    ]);
    const { user } = openList();

    await submitBlue(user);

    await waitFor(() => expect(notice()).toHaveTextContent('Pick a colour moved to Todo.'));
    expect(panels()).toEqual([panelOf('Pick a size')]);
    expect(titleLink('Pick a size')).toHaveFocus();
  });

  it('[web-697] opens the next question, in view, when the recommended option was sent as it stood', async () => {
    await world.seed({
      id: 't5',
      title: 'Pick a size',
      status: 'needs-me',
      overrides: { openQuestion: true },
    });
    await world.seedNotes('t5', [
      { id: 'q5', author: 'agent', kind: 'question', body: 'Asked', questions: QUESTIONS },
    ]);
    const recommended = QUESTIONS.map((entry) => ({
      ...entry,
      options: [{ label: 'Red', recommended: true }, { label: 'Blue' }],
    }));
    await world.seedNotes('t1', [
      { id: 'q1', author: 'agent', kind: 'question', body: 'Asked', questions: recommended },
    ]);
    const { user } = openList();
    await open(user, 'Pick a colour');
    const scrolled = scrolledRows();
    const release = holdResponses(answerClientTaskRoute.path);
    await user.click(screen.getByRole('button', { name: 'Submit answer' }));
    await waitFor(() => expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(1));
    blur();

    await poll();
    await waitFor(() => expect(group('Todo')).toHaveAccessibleName('Todo 3'));
    expect(screen.queryByText(/It stays here until you/)).toBeNull();
    release();

    await waitFor(() => expect(notice()).toHaveTextContent('Pick a colour moved to Todo.'));
    expect(panels()).toEqual([panelOf('Pick a size')]);
    expect(titleLink('Pick a size')).toHaveFocus();
    await within(panelOf('Pick a size')).findByRole('radio', { name: /Red/ });
    await advance(100);
    expect(scrolled.at(-1)).toHaveClass('rumo-task-question-block');
    expect(panelOf('Pick a size')).toContainElement(scrolled.at(-1)!);
  });

  it('[web-609] says resuming for a task that resumes at the top of Todo', async () => {
    Object.assign(
      world.tasks.find((task) => task.id === 't1')!,
      { next: 'resume' },
    );
    world.tasks = [...world.tasks].sort((a, b) => Number(b.id === 't1') - Number(a.id === 't1'));
    const { user } = openList();

    await submitBlue(user);

    await waitFor(() =>
      expect(notice()).toHaveTextContent('moved to Todo. It is at the top of Todo, resuming.'),
    );
  });

  it('[web-609] follows the task to where the List now has it', async () => {
    const { user } = openList();
    await submitBlue(user);
    await waitFor(() => expect(notice()).toHaveTextContent('moved to Todo.'));
    changeTask('t1', { status: 'running' });

    await poll();

    await waitFor(() => expect(notice()).toHaveTextContent('moved to Running.'));
  });

  it('[web-609] shows over Nothing needs you after the last row', async () => {
    changeTask('t1', { status: 'todo' });
    const { user } = openList('/list?status=needs-me');
    await open(user, 'Check the copy');

    await user.click(screen.getByRole('button', { name: 'Mark done' }));

    await waitFor(() => expect(notice()).toHaveTextContent('Check the copy moved to Done.'));
    expect(screen.getByRole('heading', { name: 'Nothing needs you.' })).toHaveFocus();
  });

  it('[web-609] speaks of the newest answer only', async () => {
    const { user } = openList();
    await submitBlue(user);
    await waitFor(() => expect(notice()).toHaveTextContent('Pick a colour'));
    await advance(600);

    await user.type(await open(user, 'Check the copy'), 'carry on');
    await user.click(screen.getByRole('button', { name: 'Send & continue' }));

    await waitFor(() => expect(notice()).toHaveTextContent('Check the copy moved to Todo.'));
    expect(document.querySelectorAll('.rumo-list-notice')).toHaveLength(1);
  });

  it('[web-609] comes after a held row is sent', async () => {
    const { user } = openList();
    await user.type(await open(user, 'Check the copy'), 'carry on');
    changeTask('t2', { status: 'waiting' });
    await poll();
    await waitFor(() => expect(panelOf('Check the copy')).toHaveTextContent('moved to Waiting'));
    // The composer ignores a press right after its buttons changed.
    await advance(600);

    await user.click(screen.getByRole('button', { name: /^Send/ }));

    await waitFor(() => expect(panels()).toEqual([]));
    await waitFor(() => expect(notice()).toHaveTextContent('Check the copy moved to'));
  });

  it('[web-610] scrolls to the title that takes the focus', async () => {
    const { user } = openList();
    await open(user, 'Pick a colour');
    await user.click(await screen.findByRole('radio', { name: /Blue/ }));
    const scrolled = scrolledRows();

    await user.click(screen.getByRole('button', { name: 'Submit answer' }));

    await waitFor(() => expect(notice()).not.toBeNull());
    const next = await row('Check the copy');
    expect(scrolled).toContain(next);
    expect(scrolled.at(-1)).toBe(notice());
  });

  it('[web-609] ignores a pointer click on a notice that appears after its row left', async () => {
    const { user, router } = openList();
    await open(user, 'Check the copy');
    const release = holdResponses(replyClientTaskRoute.path);
    await user.type(await replyBox(), 'carry on');
    await user.click(screen.getByRole('button', { name: 'Send & continue' }));
    await waitFor(() => expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1));
    await user.clear(await replyBox());
    blur();
    await poll();
    await waitFor(() => expect(panels()).toEqual([]));
    await advance(600);
    release();
    await waitFor(() => expect(notice()).toHaveTextContent('Check the copy moved to Todo.'));

    fireEvent.click(within(notice()!).getByRole('link'), { detail: 1 });

    expect(router.state.location.pathname).toBe('/list');
  });

  it('[web-610] scrolls to the next title when the open row leaves with no notice', async () => {
    const { user } = openList();
    await open(user, 'Pick a colour');
    blur();
    const scrolled = scrolledRows();
    changeTask('t1', { status: 'todo' });

    await poll();

    await waitFor(() => expect(panels()).toEqual([]));
    expect(scrolled).toContain(await row('Check the copy'));
    expect(notice()).toBeNull();
  });

  it('[web-613] moves nothing when a chip brings the open row back', async () => {
    const scrolled = scrolledRows();
    const { user, router } = openList();
    await open(user, 'Check the copy');
    await advance(100);
    const rows = () => scrolled.filter((element) => element.matches('.rumo-list-row')).length;
    expect(rows()).toBe(1);

    await act(() => router.navigate('/list?status=todo'));
    await act(() => router.navigate('/list?status=needs-me,todo'));
    await replyBox();
    await advance(100);

    expect(rows()).toBe(1);
  });
});

describe('how long the notice of an answered task lasts', () => {
  const replyAgain = async (user: ReturnType<typeof renderApp>['user']): Promise<void> => {
    changeTask('t2', { status: 'needs-me' });
    await poll();
    await advance(600);
    await user.type(await open(user, 'Check the copy'), 'carry on');
    await advance(600);
    await user.click(screen.getByRole('button', { name: 'Send & continue' }));
  };

  it('[web-610] scrolls once for an answer, not when its words change', async () => {
    const scrolled = scrolledRows();
    const { user } = openList('/list');
    const notices = () => scrolled.filter((element) => element === notice()).length;
    await replyAgain(user);
    await waitFor(() => expect(notice()).toHaveTextContent('moved to Todo.'));
    await advance(600);
    expect(document.activeElement?.matches('.rumo-list-title a, [data-heading]')).toBe(true);
    scrolled.length = 0;
    changeTask('t2', { status: 'running' });

    await poll();

    await waitFor(() => expect(notice()).toHaveTextContent('moved to Running.'));
    expect(scrolled).toEqual([]);

    await replyAgain(user);
    await waitFor(() => expect(notice()).toHaveTextContent('moved to Todo.'));
    await waitFor(() => expect(notices()).toBe(1));
  });

  it('[web-609] does not end on the List from before the command', async () => {
    const { user } = openList();
    await open(user, 'Pick a colour');
    await user.click(await screen.findByRole('radio', { name: /Blue/ }));
    const release = holdResponses(listClientTasksRoute.path);
    await user.click(screen.getByRole('button', { name: 'Submit answer' }));
    await advance(1000);
    expect(notice()).toBeNull();

    release();

    await waitFor(() => expect(notice()).toHaveTextContent('moved to Todo.'));
  });

  it('[web-609] ends when the task it showed elsewhere is back in Needs me', async () => {
    const { user } = openList('/list');
    await submitBlue(user);
    await waitFor(() => expect(notice()).toHaveTextContent('moved to Todo.'));
    changeTask('t1', { status: 'needs-me' });
    await poll();
    await waitFor(() => expect(notice()).toBeNull());
    changeTask('t1', { status: 'done' });

    await poll();

    await waitFor(() => expect(rowsOfGroup('Done')).toContain('Pick a colour'));
    expect(notice()).toBeNull();
  });

  it('[web-609] ends for a task the List never showed anywhere else', async () => {
    const { user } = openList('/list');
    await user.type(await open(user, 'Check the copy'), 'carry on');
    const release = holdResponses(replyClientTaskRoute.path);
    await user.click(screen.getByRole('button', { name: 'Send & continue' }));
    await waitFor(() => expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1));
    changeTask('t2', { status: 'needs-me' });
    release();
    await advance(1000);
    // Nothing of t2 changes on screen, and a poll due before this read ends is skipped.
    changeTask('t3', { status: 'waiting' });
    await poll();
    await waitFor(() => expect(rowsOfGroup('Waiting')).toContain('Queued'));
    changeTask('t2', { status: 'done' });

    await poll();

    await waitFor(() => expect(rowsOfGroup('Done')).toContain('Check the copy'));
    expect(notice()).toBeNull();
  });
});

describe('text written while a send is under way', () => {
  const stored = (): string => Object.values(localStorage).join(' ');

  const sendThenReopen = async (
    user: ReturnType<typeof renderApp>['user'],
    added: string,
  ): Promise<void> => {
    await user.type(await open(user, 'Check the copy'), 'carry on');
    const release = holdResponses(replyClientTaskRoute.path);
    await user.click(screen.getByRole('button', { name: 'Send & continue' }));
    await waitFor(() => expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1));
    await user.click(await answerButton('Check the copy'));
    await advance(600);
    const box = await open(user, 'Check the copy');
    if (added !== '') await user.type(box, added);
    changeTask('t2', { status: 'todo' });
    release();
    await advance(1000);
    await poll();
  };

  it('[web-616] stays in the box opened again, and holds its row', async () => {
    const { user } = openList();

    await sendThenReopen(user, ' and one more thing');

    await waitFor(() => expect(group('Needs me')).toHaveAccessibleName('Needs me 1'));
    expect(rowsOfGroup('Needs me')).toContain('Check the copy');
    expect(await replyBox()).toHaveValue('carry on and one more thing');
    expect(stored()).toContain('carry on and one more thing');
    expect(notice()).toBeNull();
  });

  it('[web-616] leaves no draft when nothing was added to the box opened again', async () => {
    const { user } = openList();

    await sendThenReopen(user, '');

    await waitFor(() => expect(panels()).toEqual([]));
    expect(stored()).not.toContain('carry on');
  });

  it('[web-616] leaves no draft after an ordinary send and a remount', async () => {
    const { user } = openList();
    await user.type(await open(user, 'Check the copy'), ' carry on ');
    await user.click(screen.getByRole('button', { name: 'Send & continue' }));
    await waitFor(() => expect(panels()).toEqual([]));
    expect(stored()).not.toContain('carry on');
    await waitFor(() => expect(rowsOfGroup('Todo')).toContain('Check the copy'));
    changeTask('t2', { status: 'needs-me' });
    await poll();
    await waitFor(() => expect(rowsOfGroup('Needs me')).toContain('Check the copy'));
    await advance(600);

    expect(await open(user, 'Check the copy')).toHaveValue('');
  });

  it('[web-616] holds the row for a note added while an answer is sent', async () => {
    const { user } = openList();
    await open(user, 'Pick a colour');
    await user.click(await screen.findByRole('radio', { name: /Blue/ }));
    await user.type(await replyBox(), 'first');
    const release = holdResponses(answerClientTaskRoute.path);
    await user.click(screen.getByRole('button', { name: 'Submit answer' }));
    await waitFor(() => expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(1));
    await user.type(await replyBox(), ' second');
    changeTask('t1', { status: 'todo' });
    release();
    await advance(1000);

    await poll();

    await waitFor(() => expect(group('Needs me')).toHaveAccessibleName('Needs me 1'));
    expect(await replyBox()).toHaveValue('first second');
  });
});

describe('a message sent again from the List', () => {
  const noteIds = (route: { path: string }) =>
    world.commandsTo(route).map((body) => body.noteId as string | undefined);
  const failed = async () => {
    await advance(5_000);
    await screen.findByText(/The message may have been sent/, {
      selector: '.rumo-task-error-sentence',
    });
  };
  // Only a row in Needs me has the button that opens and closes its box.
  const reopen = async (user: ReturnType<typeof renderApp>['user']) => {
    changeTask('t2', { status: 'needs-me' });
    await poll();
    await user.click(await answerButton('Check the copy'));
    await advance(600);
    return open(user, 'Check the copy');
  };
  const press = async (user: ReturnType<typeof renderApp>['user'], name: string) => {
    const button = () => within(panelOf('Check the copy')).getByRole('button', { name });
    await waitFor(() => expect(button()).toBeEnabled());
    await user.click(button());
  };

  beforeEach(() => {
    world.features = ['message-note-id'];
  });

  it.each([
    ['Send & continue', 'needs-me', replyClientTaskRoute],
    ['Send', 'running', sendClientTaskRoute],
    ['Stop & send', 'running', stopClientTaskRoute],
  ] as const)(
    '[web-690] %s keeps its id when the box is closed and opened again',
    async (button, status, route) => {
      const { user } = openList();
      await user.type(await open(user, 'Check the copy'), 'carry on');
      changeTask('t2', { status });
      await poll();
      await within(panelOf('Check the copy')).findByRole('button', { name: button });
      // A press that lands as the buttons change is dropped.
      await advance(1_000);
      world.answerFates.set(route.path, 'answer-lost');
      world.failReads = true;
      await press(user, button);
      await failed();

      expect(await reopen(user)).toHaveValue('carry on');
      await press(user, button);

      await waitFor(() => expect(noteIds(route)).toHaveLength(2));
      expect(noteIds(route)).toEqual([expect.any(String), noteIds(route)[0]]);
    },
  );

  it('[web-690] an old try that succeeds late leaves a newer try its id', async () => {
    const { user } = openList();
    await user.type(await open(user, 'Check the copy'), 'carry on');
    world.failReads = true;
    const release = holdResponses(replyClientTaskRoute.path);
    await press(user, 'Comment');
    await waitFor(() => expect(world.commandsTo(replyClientTaskRoute)).toHaveLength(1));
    held = null;
    await user.type(await reopen(user), ' and more');
    world.answerFates.set(replyClientTaskRoute.path, 'answer-lost');
    await press(user, 'Comment');
    await failed();
    release();
    await advance(5_000);

    await reopen(user);
    await press(user, 'Comment');

    await waitFor(() => expect(noteIds(replyClientTaskRoute)).toHaveLength(3));
    const [first, second, third] = noteIds(replyClientTaskRoute);
    expect(second).not.toBe(first);
    expect(third).toBe(second);
  });
});
