import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  answerClientTaskRoute,
  dismissQuestionClientTaskRoute,
  getClientTaskRoute,
  replyClientTaskRoute,
  rerunClientTaskRoute,
} from '@rumo/contract';
import { bindings, open, seal } from '@rumo/sealing';
import { useRef, useState, type ReactNode } from 'react';
import { createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Toasts } from '../src/components/index.js';
import { ListAnswer } from '../src/routes/list/ListAnswer.js';
import { createBrowserRegistry, useServers, type ConnectionCheck } from '../src/servers/index.js';
import { POLL_MS } from '../src/tasks/task-list.js';
import { OWNER_KEYS, frozenClock, isoAt, minutes } from './board-world.js';
import { toastOf } from './page-helpers.js';
import { PAGE_ORIGIN, renderApp } from './render.js';
import { media } from './setup.js';
import { TaskWorld } from './task-world.js';

const ID = 't1';
const PANEL_ID = 'answer-panel';
const B_ORIGIN = 'https://b.example';
const QUESTIONS = [
  {
    header: 'Colour',
    question: 'Which colour?',
    options: [{ label: 'Red' }, { label: 'Blue' }],
  },
];

let world: TaskWorld;

interface Spies {
  readonly onOpenTask: () => void;
  readonly onClose: () => void;
}

function Harness(props: Spies & { readonly taskId: string; readonly serverName: string | null }) {
  const { servers, active } = useServers();
  const [open, setOpen] = useState(true);
  const openedByPress = useRef(true);
  const server =
    props.serverName === null
      ? servers[0]
      : servers.find((candidate) => candidate.name === props.serverName);
  return (
    <>
      <button type="button" onClick={() => setOpen((current) => !current)}>
        Toggle
      </button>
      {server === undefined ? null : (
        <p>{server.id === active?.id ? 'Server is current' : 'Server is not current'}</p>
      )}
      {server !== undefined && open ? (
        <ul>
          <li className="rumo-list-row">
            <ListAnswer
              server={server}
              taskId={props.taskId}
              title="Ship it"
              offline={null}
              panelId={PANEL_ID}
              onOpenTask={props.onOpenTask}
              onClose={props.onClose}
              onSending={() => undefined}
              onCommand={() => undefined}
              onEdit={() => undefined}
              onPick={() => undefined}
              held={null}
              openedByPress={openedByPress}
            />
          </li>
        </ul>
      ) : null}
      <Toasts />
    </>
  );
}

const routerFor = (element: ReactNode) =>
  createMemoryRouter(
    [
      { path: '/list', element },
      { path: '/tasks/:id', element: <p>Task page</p> },
    ],
    { initialEntries: ['/list?status=needs-me'] },
  );

const spies = () => ({ onOpenTask: vi.fn<() => void>(), onClose: vi.fn<() => void>() });

const mount = (taskId = ID) => {
  vi.stubGlobal('fetch', world.fetch);
  const calls = spies();
  const view = renderApp({
    router: routerFor(<Harness taskId={taskId} serverName={null} {...calls} />),
    check: world.check,
    clock: frozenClock,
  });
  return { ...view, ...calls };
};

const panel = (): Promise<HTMLElement> => screen.findByRole('region', { name: 'Answer Ship it' });
const replyBox = (): Promise<HTMLElement> => screen.findByRole('textbox', { name: 'Reply' });
const taskReads = (of: TaskWorld = world): number =>
  of.requests.filter((request) => request.startsWith(`GET ${getClientTaskRoute.path}`)).length;
const sentence = (): string | null | undefined =>
  document.querySelector('.rumo-task-error-sentence')?.textContent;

const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

const seedQuestion = async (of: TaskWorld = world, id = ID) => {
  await of.seed({ id, title: 'Ship it', status: 'needs-me', overrides: { openQuestion: true } });
  await of.seedNotes(id, [
    { id: 'm1', author: 'agent', body: 'Before the question', ageMinutes: 40 },
    { id: 'q1', author: 'agent', kind: 'question', body: 'Asked', questions: QUESTIONS },
  ]);
};

const asking = (element: HTMLElement): (string | null)[] =>
  [...element.querySelectorAll('.rumo-task-who, .rumo-list-ask')].map((line) => line.textContent);

const answerSent = async (of: TaskWorld, id: string) => {
  const [command] = of.commandsTo(answerClientTaskRoute);
  const message = command?.message as { body: string };
  return {
    questionNoteId: command?.questionNoteId,
    text: await open(
      await OWNER_KEYS,
      bindings.note({ field: 'note.body', taskId: id, author: 'user', kind: 'answer' }),
      message.body,
    ),
  };
};

beforeEach(() => {
  world = new TaskWorld({ session: 'not-required' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the first load of the answer panel', () => {
  it('[web-591] says it is loading, with no box yet', async () => {
    await seedQuestion();
    world.holdReads = new Promise<void>(() => undefined);
    mount();

    expect(await screen.findByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open task' })).toBeInTheDocument();
  });

  it('[web-591] says that a task is not found', async () => {
    mount('missing');

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('Task not found');
    expect(within(await panel()).queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('[web-591] says that the task could not be loaded', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await seedQuestion();
    world.failReads = true;
    mount();

    await advance(5000);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the task.');
  });

  it('[web-591] scrolls itself into view once, and not again on a poll', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const scrolled: Element[] = [];
    vi.spyOn(window.HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (
      this: HTMLElement,
    ) {
      scrolled.push(this);
    });
    world.eventsStatus = 500;
    await seedQuestion();
    mount();
    await screen.findByRole('radio', { name: /Red/ });
    const before = taskReads();

    await advance(POLL_MS * 2);

    expect(taskReads()).toBeGreaterThan(before);
    expect(scrolled.filter((element) => element.matches('.rumo-list-row'))).toHaveLength(1);
  });
});

describe('what the answer panel shows', () => {
  const tall = (): void => {
    vi.spyOn(window.HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(400);
    vi.spyOn(window.HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(60);
  };
  const messageOf = (found: HTMLElement): HTMLElement =>
    found.querySelector<HTMLElement>('.rumo-list-message') as HTMLElement;

  it('[web-604] shows the message before the question above its cards, shortened until opened', async () => {
    tall();
    await seedQuestion();
    const { user } = mount();
    const found = await panel();
    const radio = await within(found).findByRole('radio', { name: /Red/ });

    const message = messageOf(found);
    expect(message).toHaveTextContent('Agent · Comment · 40 min ago');
    expect(within(message).getByText('Before the question')).toBeVisible();
    expect(message.compareDocumentPosition(radio)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    const more = within(message).getByRole('button', { name: 'Show full message' });
    expect(more).toHaveAttribute('aria-expanded', 'false');

    await user.click(more);

    expect(within(message).getByRole('button', { name: 'Show less' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('[web-604] does not show a message that says what the question says', async () => {
    await seedQuestion();
    await world.seedNotes(ID, [
      { id: 'm1', author: 'agent', body: ' **Which**  colour?\n' },
      { id: 'q1', author: 'agent', kind: 'question', body: 'Asked', questions: QUESTIONS },
    ]);
    mount();
    const found = await panel();
    await within(found).findByRole('radio', { name: /Red/ });

    expect(messageOf(found)).not.toBeVisible();
  });

  it('[web-604] shows the message in full when no question is open', async () => {
    tall();
    await world.seed({ id: ID, title: 'Ship it', status: 'needs-me' });
    await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: 'All of it' }]);
    mount();
    const found = await panel();

    expect(await within(found).findByText('All of it')).toBeVisible();
    expect(within(found).queryByRole('button', { name: /Show/ })).toBeNull();
  });

  it('[web-607] never scrolls the page to show an answer chip', async () => {
    const scrolled: Element[] = [];
    vi.spyOn(window.HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (
      this: HTMLElement,
    ) {
      scrolled.push(this);
    });
    await seedQuestion();
    const { user } = mount();
    const found = await panel();

    await user.click(await within(found).findByRole('radio', { name: /Red/ }));

    expect(scrolled.filter((element) => element.matches('li:not(.rumo-list-row)'))).toEqual([]);
  });

  it('[web-606] sits above the on-screen keyboard', async () => {
    const viewport = Object.assign(new EventTarget(), { height: 500, scale: 1, offsetTop: 0 });
    vi.stubGlobal('visualViewport', viewport);
    vi.stubGlobal('innerHeight', 800);
    media.width = 768;
    await seedQuestion();
    mount();
    const found = await panel();
    await within(found).findByRole('radio', { name: /Red/ });

    expect(within(found).getByRole('region', { name: 'Task actions' }).style.bottom).toBe(
      'max(var(--list-bar-floor, 0px), 300px)',
    );
  });

  it('[web-597] puts Open task first, also while the task is loading', async () => {
    world.holdReads = new Promise<void>(() => undefined);
    mount();
    const found = await panel();

    expect(found.firstElementChild).toBe(within(found).getByRole('link', { name: 'Open task' }));
  });

  it('[web-592] shows the cards of an open question in the panel the row controls', async () => {
    await seedQuestion();
    mount();

    const found = await panel();
    expect(await within(found).findByRole('radio', { name: /Red/ })).toBeInTheDocument();
    expect(found).toHaveAttribute('id', PANEL_ID);
    expect(found).toHaveAttribute('tabindex', '-1');
    expect(within(found).getByRole('region', { name: 'Task actions' })).toHaveClass(
      'rumo-composer',
    );
  });

  it('[web-604] says who asked and when over the lead of the question', async () => {
    await seedQuestion();
    mount();
    const found = await panel();

    await waitFor(() =>
      expect(asking(found)).toEqual([
        'Agent · Question · 30 min ago· Number keys pick an option',
        'Asked',
      ]),
    );
  });

  it('[web-592] shows an unreadable question with its Dismiss, the last message and the reply box', async () => {
    await seedQuestion();
    const question = world.threads.get(ID)?.[1] as { questions: string };
    question.questions = await seal(await OWNER_KEYS, bindings.title({ task: ID }), 'other');
    const { user } = mount();

    expect(await screen.findByText('The question cannot be read')).toBeInTheDocument();
    expect(screen.getByText('Before the question')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send & continue' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() =>
      expect(world.commandsTo(dismissQuestionClientTaskRoute)).toEqual([
        { id: ID, questionNoteId: 'q1' },
      ]),
    );
  });

  it('[web-611] puts the message above an unreadable question', async () => {
    await seedQuestion();
    const question = world.threads.get(ID)?.[1] as { questions: string };
    question.questions = await seal(await OWNER_KEYS, bindings.title({ task: ID }), 'other');
    mount();

    const card = await screen.findByText('The question cannot be read');
    expect(screen.getByText('Before the question').compareDocumentPosition(card)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  const seedPr = async (): Promise<void> => {
    const pr = await seal(
      await OWNER_KEYS,
      bindings.pr(ID),
      'https://github.com/acme/rumo/pull/412',
    );
    Object.assign(world.tasks[0]!, { prs: [{ id: 'pr1', pr, state: 'open' }] });
  };

  it('[web-611] lists the pull requests between the message and the box, with no Remove', async () => {
    await world.seed({ id: ID, title: 'Ship it', status: 'needs-me' });
    await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: 'PR is open' }]);
    await seedPr();
    mount();
    const found = await panel();

    await within(found).findByText('PR is open');
    const link = await within(found).findByRole('link', { name: 'acme/rumo#412' });
    expect(link).toHaveAttribute('href', 'https://github.com/acme/rumo/pull/412');
    expect(within(found).getByText('PR is open').compareDocumentPosition(link)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(link.compareDocumentPosition(await replyBox())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(found).queryByRole('button', { name: /Remove/ })).toBeNull();
    expect(within(found).queryByText('Open')).toBeNull();
  });

  it('[web-611] lists none above question cards', async () => {
    await seedQuestion();
    await seedPr();
    mount();
    const found = await panel();
    await within(found).findByRole('radio', { name: /Red/ });

    expect(within(found).queryByRole('link', { name: 'acme/rumo#412' })).toBeNull();
  });

  it('[web-612] scrolls a field the owner tabs to once, and not again when it is focused again', async () => {
    await world.seed({ id: ID, title: 'Ship it', status: 'needs-me' });
    const { user } = mount();
    const found = await panel();
    const link = await within(found).findByRole('link', { name: 'Open task' });
    const scrolled = vi.spyOn(window.HTMLElement.prototype, 'scrollIntoView');
    const onLink = (): number =>
      scrolled.mock.contexts.filter((element) => element === link).length;
    act(() => screen.getByRole('button', { name: 'Toggle' }).focus());

    await user.tab();

    expect(link).toHaveFocus();
    expect(onLink()).toBe(1);
    act(() => link.blur());
    act(() => link.focus());
    expect(onLink()).toBe(1);
  });

  it('[web-612] scrolls a field the owner presses', async () => {
    await seedQuestion();
    const { user } = mount();
    const found = await panel();
    const box = await within(found).findByRole('textbox', { name: /Other/ });
    const scrolled = vi.spyOn(window.HTMLElement.prototype, 'scrollIntoView');

    await user.click(box);

    expect(scrolled.mock.contexts.filter((element) => element === box)).toHaveLength(1);
  });

  it('[web-592] shows the newest comment of the agent in full, as Markdown, when nothing is asked', async () => {
    await world.seed({ id: ID, title: 'Ship it', status: 'needs-me' });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'agent', body: 'An older message', ageMinutes: 50 },
      { id: 'n2', author: 'agent', body: 'Done it.\n\nThe **last** paragraph', ageMinutes: 40 },
      { id: 'n3', author: 'user', body: 'A note of mine', ageMinutes: 30 },
    ]);
    mount();

    expect((await screen.findByText('last')).tagName).toBe('STRONG');
    expect(screen.getByText('Done it.')).toBeInTheDocument();
    expect(screen.queryByText('An older message')).not.toBeInTheDocument();
    expect(screen.queryByText('A note of mine')).not.toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('[web-592] says so when the newest comment cannot be read', async () => {
    await world.seed({ id: ID, title: 'Ship it', status: 'needs-me' });
    await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: 'x' }]);
    const note = world.threads.get(ID)?.[0] as { body: string };
    note.body = await seal(await OWNER_KEYS, bindings.title({ task: ID }), 'wrong binding');
    mount();

    expect(await screen.findByText('This note could not be read.')).toBeInTheDocument();
  });

  it('[web-593] says why the run failed and offers Re-run fresh', async () => {
    await world.seed({ id: ID, title: 'Ship it', status: 'needs-me' });
    await world.seedNotes(ID, [
      {
        id: 'n1',
        author: 'system',
        kind: 'event',
        body: 'The agent stopped with an error on buildbox: boom.',
        by: 'buildbox',
      },
    ]);
    const { user } = mount();

    expect(await screen.findByRole('alert')).toHaveTextContent('boom.');
    await user.click(screen.getByRole('button', { name: 'Re-run fresh' }));
    await waitFor(() => expect(world.commandsTo(rerunClientTaskRoute)).toEqual([{ id: ID }]));
  });
});

describe('answering in the panel', () => {
  it('[web-594] sends the pick and the text to the open question', async () => {
    await seedQuestion();
    const { user } = mount();

    await user.click(await screen.findByRole('radio', { name: /Blue/ }));
    await user.type(await replyBox(), 'and quickly');
    await user.click(screen.getByRole('button', { name: 'Submit answer' }));

    await waitFor(() => expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(1));
    expect(await answerSent(world, ID)).toEqual({
      questionNoteId: 'q1',
      text: '- Colour: Which colour? → Blue\n\nand quickly',
    });
  });

  it('[web-594] sends a reply when nothing is asked', async () => {
    await world.seed({ id: ID, title: 'Ship it', status: 'needs-me' });
    const { user } = mount();

    await user.type(await replyBox(), 'carry on');
    await user.click(screen.getByRole('button', { name: 'Send & continue' }));

    await waitFor(() =>
      expect(world.commandsTo(replyClientTaskRoute)).toMatchObject([{ id: ID, resume: true }]),
    );
  });

  it('[web-594] keeps the panel and the text when the answer is refused, and Try again sends it', async () => {
    await seedQuestion();
    world.failCommand = answerClientTaskRoute.path;
    const { user } = mount();

    await user.click(await screen.findByRole('radio', { name: /Blue/ }));
    await user.type(await replyBox(), 'and quickly');
    await user.click(screen.getByRole('button', { name: 'Submit answer' }));

    await waitFor(() => expect(sentence()).toContain('Nothing was changed.'));
    expect(toastOf()).toHaveTextContent('Nothing was changed.');
    expect(await replyBox()).toHaveValue('and quickly');
    expect(screen.getByRole('radio', { name: /Blue/ })).toBeChecked();

    world.failCommand = null;
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(2));
    await waitFor(async () => expect(await replyBox()).toHaveValue(''));
    expect(sentence()).toBeUndefined();
  });

  it('[web-595] takes the submit key only while focus is inside the panel', async () => {
    await seedQuestion();
    const { user } = mount();
    const pick = await screen.findByRole('radio', { name: /Blue/ });
    await user.click(pick);

    act(() => screen.getByRole('button', { name: 'Toggle' }).focus());
    await user.keyboard('{Control>}{Enter}{/Control}');
    act(() => (document.activeElement as HTMLElement).blur());
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(0);

    act(() => pick.focus());
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(world.commandsTo(answerClientTaskRoute)).toHaveLength(1));
  });

  it('[web-596] keeps the text as a draft while it is closed', async () => {
    await seedQuestion();
    const { user } = mount();
    await user.type(await replyBox(), 'half an answer');

    await user.click(screen.getByRole('button', { name: 'Toggle' }));
    expect(screen.queryByRole('textbox', { name: 'Reply' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Toggle' }));

    expect(await replyBox()).toHaveValue('half an answer');
  });

  it('[web-590] stops reading the task once it is closed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    world.eventsStatus = 500;
    await seedQuestion();
    mount();
    await screen.findByRole('radio', { name: /Red/ });
    const open = taskReads();
    await advance(POLL_MS * 2);
    expect(taskReads()).toBeGreaterThan(open);

    fireEvent.click(screen.getByRole('button', { name: 'Toggle' }));
    await advance(0);
    const closed = taskReads();
    await advance(POLL_MS * 3);

    expect(taskReads()).toBe(closed);
  });
});

describe('leaving the panel', () => {
  it('[web-597] tells its owner when Open task is followed, and goes to the task page', async () => {
    await seedQuestion();
    const { user, router, onOpenTask } = mount();
    await screen.findByRole('radio', { name: /Red/ });

    await user.click(screen.getByRole('link', { name: 'Open task' }));

    expect(onOpenTask).toHaveBeenCalledTimes(1);
    expect(router.state.location.pathname).toBe(`/tasks/${ID}`);
    expect(router.state.location.state).toEqual({ listSearch: '?status=needs-me' });
  });

  it('[web-598] closes on Esc from the text field', async () => {
    await seedQuestion();
    const { user, onClose } = mount();

    await user.click(await replyBox());
    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('[web-598] keeps Esc for the skill list first', async () => {
    world.catalogs = [
      { name: 'laptop', catalog: JSON.stringify({ skills: [{ name: 'review' }] }) },
    ];
    await world.seed({
      id: ID,
      title: 'Ship it',
      status: 'needs-me',
      overrides: { machine: 'laptop' },
    });
    const { user, onClose } = mount();
    const box = await replyBox();
    await waitFor(() => expect(world.requests.some((r) => r.includes('catalogs'))).toBe(true));
    await user.type(box, '/');
    await screen.findByRole('listbox', { name: 'Skills' });

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Skills' })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('[web-598] ignores Esc while text is being composed', async () => {
    await seedQuestion();
    const { onClose } = mount();

    fireEvent.keyDown(await replyBox(), { key: 'Escape', isComposing: true });

    expect(onClose).not.toHaveBeenCalled();
  });

  it('[web-598] ignores Esc from a dialog that is outside the panel in the document', async () => {
    await world.seed({
      id: ID,
      title: 'Ship it',
      status: 'running',
      overrides: { lastActiveAt: isoAt(-minutes(30)) },
    });
    const { user, container, onClose } = mount();
    await user.click(await screen.findByRole('button', { name: 'Take back' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take the task back?' });
    const home = dialog.parentElement as HTMLElement;

    // Mantine renders its portals in place under test, so the dialog is moved out by hand.
    container.append(dialog);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    home.append(dialog);

    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('a task of a server that is not current', () => {
  const mountOnB = async () => {
    const other = new TaskWorld({ session: 'not-required' });
    await seedQuestion(other, 'b1');
    const registry = createBrowserRegistry({ pageOrigin: PAGE_ORIGIN });
    const added = await registry.add({ name: 'Server B', address: B_ORIGIN });
    if (!added.ok) throw new Error('the server was not added');
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL, init?: RequestInit) =>
        (new URL(String(input), PAGE_ORIGIN).origin === B_ORIGIN ? other : world).fetch(
          input,
          init,
        ),
      ),
    );
    const check: ConnectionCheck = async (server, transport) =>
      (server.id === added.entry.id ? other : world).check(server, transport);
    const calls = spies();
    const view = renderApp({
      router: routerFor(<Harness taskId="b1" serverName="Server B" {...calls} />),
      registry,
      check,
      clock: frozenClock,
    });
    return { ...view, ...calls, other };
  };

  it('[web-599] reads and answers it there, and leaves the current server as it was', async () => {
    const { user, other } = await mountOnB();

    await user.click(await screen.findByRole('radio', { name: /Blue/ }));
    await user.click(screen.getByRole('button', { name: 'Submit answer' }));

    await waitFor(() => expect(other.commandsTo(answerClientTaskRoute)).toHaveLength(1));
    expect(taskReads(world)).toBe(0);
    expect(world.commands).toEqual([]);
    expect(screen.getByText('Server is not current')).toBeInTheDocument();
  });
});
