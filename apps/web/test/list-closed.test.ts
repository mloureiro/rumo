import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { frozenClock } from './board-world.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';
import { PROJECT_WORK } from './task-world.js';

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

      await user.click(await screen.findByRole('button', { name: /^Project: / }));
      await user.click(await screen.findByRole('menuitem', { name: /^Work( \d+ open tasks?)?$/ }));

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
