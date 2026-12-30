import { bindings, seal } from '@rumo/sealing';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OWNER_KEYS, frozenClock } from './board-world.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';
import { PROJECT_WORK } from './task-world.js';
import { chooseProject } from './scope.js';

const CLOSED = '/list?status=closed';

let world: PagesWorld;

const render = (path: string) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

const rowOf = async (title: string): Promise<HTMLElement> => {
  const text = await screen.findByText(title);
  const row = text.closest('li');
  if (row === null) throw new Error(`no row for ${title}`);
  return row;
};

beforeEach(() => {
  world = new PagesWorld({ session: 'not-required' });
  world.features = ['schedules', 'projects'];
  world.projects = [
    { id: '11111111-1111-4111-8111-111111111111', name: 'Home' },
    { id: PROJECT_WORK, name: 'Work' },
  ];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the Closed group', () => {
  it('[web-068] lists closed tasks newest first and leaves open tasks out', async () => {
    await world.seedTask({
      id: '77777777-7777-4777-8777-777777777771',
      title: 'Old closed',
      status: 'done',
      overrides: { closed: true, updatedAt: '2026-11-20T12:00:00.000Z' },
    });
    await world.seedTask({
      id: '77777777-7777-4777-8777-777777777772',
      title: 'New closed',
      status: 'done',
      overrides: { closed: true, updatedAt: '2026-11-25T11:00:00.000Z' },
    });
    await world.seedTask({
      id: '77777777-7777-4777-8777-777777777773',
      title: 'Still open',
      status: 'todo',
    });
    render(CLOSED);

    await waitFor(() =>
      expect(
        within(screen.getByRole('region', { name: 'Closed 2' }))
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(['New closed', 'Old closed']),
    );
    const list = screen.getByRole('region', { name: 'Closed 2' });
    expect(screen.queryByText('Still open')).not.toBeInTheDocument();
    expect(within(list).getByRole('link', { name: 'New closed' })).toHaveAttribute(
      'href',
      '/tasks/77777777-7777-4777-8777-777777777772',
    );
  });

  const seedShut = (id: number, title: string, serverText?: string) =>
    world.seedTask({
      id: `77777777-7777-4777-8777-77777777777${id}`,
      title,
      status: 'done',
      overrides: {
        closed: true,
        lastNote: {
          createdAt: '2026-11-25T11:00:00.000Z',
          preview: null,
          author: serverText === undefined ? 'user' : 'server',
          kind: serverText === undefined ? 'comment' : 'event',
          ...(serverText === undefined ? {} : { serverText }),
        },
      },
    });

  it('[web-474] a row the cleanup closed says why, and no other last note does', async () => {
    world.features = ['server-note-text'];
    await seedShut(1, 'Aged', 'Closed after 7 days in Done.');
    await seedShut(2, 'By hand', 'Closed.');
    await seedShut(3, 'Marked', 'Marked done.');
    await seedShut(4, 'Commented');
    render(CLOSED);

    expect(await rowOf('Aged')).toHaveTextContent('Closed after 7 days in Done.');
    expect(await rowOf('By hand')).not.toHaveTextContent('Closed');
    expect(await rowOf('Marked')).not.toHaveTextContent('Marked done');
    expect(await rowOf('Commented')).not.toHaveTextContent('Closed');
  });

  it('[web-474] a row its feed closed says which feed, only from the note of the machine', async () => {
    const REASON = 'Closed by the feed github › issues: the item is gone.';
    const seedNoted = async (
      last: number,
      title: string,
      author: 'agent' | 'system',
      text: string,
    ) => {
      const taskId = `77777777-7777-4777-8777-77777777777${last}`;
      const binding = bindings.note({ field: 'note.preview', taskId, author, kind: 'comment' });
      const preview = await seal(await OWNER_KEYS, binding, text);
      await world.seedTask({
        id: taskId,
        title,
        status: 'todo',
        overrides: {
          closed: true,
          lastNote: { createdAt: '2026-11-25T11:00:00.000Z', author, kind: 'comment', preview },
        },
      });
    };
    await seedNoted(1, 'Gone', 'system', REASON);
    await seedNoted(2, 'Quoted', 'agent', REASON);
    await seedNoted(3, 'Requeued', 'system', 'New version v2. Queued again.');
    render(CLOSED);

    await waitFor(async () => expect(await rowOf('Gone')).toHaveTextContent(REASON));
    expect(await rowOf('Quoted')).not.toHaveTextContent('Closed by');
    expect(await rowOf('Requeued')).not.toHaveTextContent('New version');
  });

  it('[web-474] asks no server for the note text that does not offer it', async () => {
    await seedShut(1, 'Aged', 'Closed after 7 days in Done.');
    render(CLOSED);

    expect(await rowOf('Aged')).not.toHaveTextContent('Closed after');
    expect(world.taskLists.filter((query) => query.includes('withServerNote'))).toEqual([]);
  });

  it('[web-232] a closed list that could not be loaded shows a danger notice with Try again, which loads it', async () => {
    await world.seedTask({
      id: '77777777-7777-4777-8777-777777777771',
      title: 'Old closed',
      status: 'done',
      overrides: { closed: true },
    });
    world.failing.add('closed-list');
    const { user } = render(CLOSED);

    const sentence = await screen.findByText('The closed tasks could not be loaded.');
    expect(sentence.closest('[data-tone]')).toHaveAttribute('data-tone', 'danger');
    world.failing.delete('closed-list');
    await user.click(
      within(sentence.closest('[data-tone]') as HTMLElement).getByRole('button', {
        name: 'Try again',
      }),
    );

    expect(await screen.findByRole('link', { name: 'Old closed' })).toBeInTheDocument();
    expect(screen.queryByText('The closed tasks could not be loaded.')).not.toBeInTheDocument();
  });

  it('[web-232] a closed list that fails to refresh says so above the rows it already has', async () => {
    for (const [index, title] of ['Stays closed', 'Comes back'].entries()) {
      await world.seedTask({
        id: `77777777-7777-4777-8777-77777777777${index}`,
        title,
        status: 'done',
        overrides: { closed: true },
      });
    }
    const { user } = render(CLOSED);
    const leaving = await rowOf('Comes back');

    world.failing.add('closed-list');
    await user.click(within(leaving).getByRole('button', { name: 'Reopen' }));

    const sentence = await screen.findByText('The closed tasks could not be loaded.');
    const group = screen.getByRole('region', { name: /^Closed/ });
    const row = within(group).getByRole('link', { name: 'Stays closed' });
    expect(group).toContainElement(sentence);
    expect(sentence.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    world.failing.delete('closed-list');
    await user.click(within(group).getByRole('button', { name: 'Try again' }));

    await waitFor(() =>
      expect(screen.queryByText('The closed tasks could not be loaded.')).not.toBeInTheDocument(),
    );
  });

  it('[web-068] says so when nothing is closed', async () => {
    render(CLOSED);
    expect(await screen.findByText('There are no closed tasks.')).toBeInTheDocument();
  });

  describe('project on the row', () => {
    beforeEach(async () => {
      await world.seedTask({
        id: '77777777-7777-4777-8777-777777777774',
        title: 'Tidy the shed',
        status: 'done',
        overrides: { closed: true },
      });
      await world.seedTask({
        id: '77777777-7777-4777-8777-777777777775',
        title: 'File the invoice',
        status: 'done',
        overrides: { closed: true, projectId: PROJECT_WORK },
      });
    });

    it('[web-068] names the project on each row when All projects is chosen', async () => {
      render(CLOSED);

      const home = await rowOf('Tidy the shed');
      await waitFor(() => expect(home).toHaveTextContent('Home'));
      expect(await rowOf('File the invoice')).toHaveTextContent('Work');
    });

    it('[web-068] names no project once one is chosen in the header', async () => {
      const { user } = render(CLOSED);
      await rowOf('Tidy the shed');

      await chooseProject(user, 'Work');

      await waitFor(() => expect(screen.queryByText('Tidy the shed')).not.toBeInTheDocument());
      expect(await rowOf('File the invoice')).not.toHaveTextContent('Work');
    });

    it('[web-068] names no project when the server has only one', async () => {
      world.projects = [{ id: '11111111-1111-4111-8111-111111111111', name: 'Home' }];
      render(CLOSED);

      expect(await rowOf('Tidy the shed')).not.toHaveTextContent('Home');
    });
  });
});
