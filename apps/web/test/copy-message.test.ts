import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { bindings, seal } from '@rumo/sealing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OWNER_KEYS, frozenClock } from './board-world.js';
import { toastOf } from './page-helpers.js';
import { renderApp } from './render.js';
import { chooseTaskMenuItem } from './task-menu.js';
import { TaskWorld } from './task-world.js';

const ID = 't1';
const PARENT = 'parent-1';
const REFUSED = 'The browser did not allow copying.';

const SOURCE =
  '## Plan\n\n- **one**\n- _two_\n\n```ts\nconst answer = 42;\n```\n\n[docs](https://example.test)\n';
const PROMPT = `# Make the badge\n\n1. read the palette\n2. **ship** it\n\n\`\`\`sh\npnpm test\n\`\`\`\n\n`;

let world: TaskWorld;

const openTask = () => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path: `/tasks/${ID}`, check: world.check, clock: frozenClock });
};

const clipboard = (write = vi.fn(async (text: string): Promise<void> => void text)) => {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: write },
    configurable: true,
  });
  return write;
};

const copyButton = (name: string) => screen.findByRole('button', { name: `${name} as markdown` });

const measured = (scrollHeight: number, clientHeight: number): void => {
  vi.spyOn(window.HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(scrollHeight);
  vi.spyOn(window.HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(clientHeight);
};

beforeEach(() => {
  world = new TaskWorld({ session: 'not-required' });
  world.features = ['projects', 'directories', 'transcripts', 'apply-polish'];
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('copying a message as markdown', () => {
  it('[web-650] Copy under a collapsed prompt writes the whole source, unchanged', async () => {
    measured(120, 72);
    await world.seed({ id: ID, title: 'Prompted', status: 'needs-me', prompt: PROMPT });
    await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: 'Done it' }]);
    const { user } = openTask();
    const write = clipboard();

    expect(await screen.findByRole('button', { name: 'Show full prompt' })).toBeInTheDocument();
    await user.click(await copyButton('Copy prompt'));

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(write.mock.calls[0]?.[0]).toBe(PROMPT);
  });

  it.each([
    ['your note', 'user'],
    ['agent note', 'agent'],
  ] as const)(
    '[web-650] Copy under %s writes its body with every markdown mark',
    async (what, author) => {
      await world.seed({ id: ID, title: 'Talk', status: 'needs-me' });
      await world.seedNotes(ID, [{ id: 'n1', author, body: SOURCE }]);
      const { user } = openTask();
      const write = clipboard();

      await user.click(await copyButton(`Copy ${what}`));

      await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      expect(write.mock.calls[0]?.[0]).toBe(SOURCE);
    },
  );

  it('[web-651] says Copied with a status for two seconds and then goes back to Copy', async () => {
    await world.seed({ id: ID, title: 'Talk', status: 'needs-me' });
    await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: SOURCE }]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    openTask();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const write = clipboard();

    const button = await copyButton('Copy agent note');
    await user.click(button);

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(button).toHaveAccessibleName('Copied agent note as markdown');
    expect(button).toHaveAttribute('data-state', 'copied');
    expect(screen.getAllByRole('status').some((status) => status.textContent === 'Copied.')).toBe(
      true,
    );
    expect(() => toastOf()).toThrow();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_900);
    });
    expect(button).toHaveAccessibleName('Copied agent note as markdown');
    expect(button).toHaveAttribute('data-state', 'copied');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(button).toHaveAccessibleName('Copy agent note as markdown');
    expect(button).toHaveAttribute('data-state', 'idle');
  });

  it.each([
    ['rejects the write', () => clipboard(vi.fn(async () => Promise.reject(new Error('denied'))))],
    [
      'has no clipboard',
      () => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }),
    ],
  ])(
    '[web-651] says so beside the button, and in no toast, when the browser %s',
    async (_name, arrange) => {
      await world.seed({ id: ID, title: 'Talk', status: 'needs-me' });
      await world.seedNotes(ID, [{ id: 'n1', author: 'agent', body: SOURCE }]);
      const { user } = openTask();
      arrange();

      const button = await copyButton('Copy agent note');
      await user.click(button);

      const line = await within(button.closest('.rumo-task-actions') as HTMLElement).findByRole(
        'alert',
      );
      expect(line).toHaveTextContent(REFUSED);
      expect(button).toHaveAccessibleName('Copy agent note as markdown');
      expect(() => toastOf()).toThrow();
    },
  );

  it('[web-652] puts no button on events, an unreadable prompt or note, or an empty body', async () => {
    const task = await world.seed({ id: ID, title: 'Quiet', status: 'needs-me', prompt: 'x' });
    task.input = await seal(await OWNER_KEYS, bindings.title({ task: ID }), 'wrong binding');
    await world.seedNotes(ID, [
      { id: 'n1', author: 'server', kind: 'event', body: 'Moved from backlog to todo.' },
      { id: 'n2', author: 'system', kind: 'event', body: 'Boom on buildbox.' },
      { id: 'n3', author: 'agent', body: 'x' },
      { id: 'n4', author: 'agent', body: '' },
    ]);
    const broken = world.threads.get(ID)?.[2] as { body: string };
    broken.body = await seal(await OWNER_KEYS, bindings.title({ task: ID }), 'wrong binding');
    openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    expect(await within(thread).findByText('This note could not be read.')).toBeInTheDocument();
    expect(within(thread).getAllByText('The prompt of this task cannot be read.')).not.toHaveLength(
      0,
    );
    expect(within(thread).getAllByRole('article')).toHaveLength(5);
    expect(within(thread).queryAllByRole('button', { name: /as markdown$/ })).toEqual([]);
  });

  it('[web-652] puts no button on a Polish card', async () => {
    await world.seed({ id: PARENT, title: 'Rough', status: 'backlog', prompt: 'rough notes' });
    await world.seed({
      id: ID,
      title: 'Polish: Rough',
      status: 'needs-me',
      overrides: { parentId: PARENT },
    });
    world.parentOf.set(ID, PARENT);
    await world.seedNotes(ID, [
      {
        id: 'p1',
        author: 'agent',
        kind: 'polish',
        body: JSON.stringify({ target: PARENT, title: 'Sharper', prompt: 'A **clearer** prompt' }),
      },
    ]);
    openTask();

    await screen.findByRole('button', { name: 'Apply polished prompt' });
    const names = screen.getAllByRole('button', { name: /as markdown$/ }).map((b) => b.textContent);
    expect(names).toEqual(['Copy prompt as markdown']);
  });

  it('[web-652] puts no button on the open question card', async () => {
    await world.seed({
      id: ID,
      title: 'Asking',
      status: 'needs-me',
      prompt: 'Pick one',
      overrides: { openQuestion: true },
    });
    await world.seedNotes(ID, [
      {
        id: 'q1',
        author: 'agent',
        kind: 'question',
        body: 'Questions',
        questions: [{ header: 'Colour', question: 'Which colour?', options: [{ label: 'Red' }] }],
      },
    ]);
    openTask();

    await screen.findByRole('group', { name: 'Which colour?' });
    const names = screen.getAllByRole('button', { name: /as markdown$/ }).map((b) => b.textContent);
    expect(names).toEqual(['Copy prompt as markdown']);
  });

  it('[web-653] Runs puts Copy under replies and notes and writes their text, and nothing under thinking or tool calls', async () => {
    await world.seed({ id: ID, title: 'Transcribed', status: 'needs-me' });
    await world.seedRun(ID, 'run-first-0001', [
      { seq: 0, kind: 'text', data: { type: 'text', text: SOURCE } },
      { seq: 1, kind: 'thinking', data: { type: 'thinking', thinking: 'Weighing the palette' } },
      { seq: 2, kind: 'tool_use', data: { id: 'tu1', name: 'Read', input: {} } },
      { seq: 3, kind: 'note', data: { type: 'note', message: '**Remember** the palette' } },
    ]);
    const { user } = openTask();
    const write = clipboard();
    await screen.findByRole('heading', { name: 'Transcribed' });

    await chooseTaskMenuItem(user, 'Transcript');
    const drawer = await screen.findByRole('region', { name: 'Runs' });
    await within(drawer).findByText('Weighing the palette');

    expect(
      within(drawer)
        .getAllByRole('button', { name: /as markdown$/ })
        .map((button) => button.textContent),
    ).toEqual(['Copy reply as markdown', 'Copy note as markdown']);
    await user.click(within(drawer).getByRole('button', { name: 'Copy reply as markdown' }));
    await user.click(within(drawer).getByRole('button', { name: 'Copy note as markdown' }));

    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write.mock.calls.map(([text]) => text)).toEqual([SOURCE, '**Remember** the palette']);
  });

  it('[web-654] names what each button copies, and the button keeps focus when pressed', async () => {
    await world.seed({ id: ID, title: 'Names', status: 'needs-me', prompt: 'A prompt' });
    await world.seedNotes(ID, [
      { id: 'n1', author: 'user', body: 'My note' },
      { id: 'n2', author: 'agent', body: 'Its note' },
    ]);
    const { user } = openTask();

    const thread = await screen.findByRole('region', { name: 'Thread' });
    const buttons = await within(thread).findAllByRole('button', { name: /as markdown$/ });
    expect(buttons.map((button) => button.textContent)).toEqual([
      'Copy prompt as markdown',
      'Copy your note as markdown',
      'Copy agent note as markdown',
    ]);
    for (const button of buttons) {
      await user.click(button);
      expect(button).toHaveFocus();
    }
  });
});
