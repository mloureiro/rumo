import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { frozenClock } from './board-world.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import { media } from './setup.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const worldWithTasks = async (): Promise<ProjectsWorld> => {
  const world = new ProjectsWorld({ session: 'not-required' });
  world.features = ['projects'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
  ]);
  await world.seed({ id: 'n1', title: 'Home needs me', status: 'needs-me' });
  await world.seed({
    id: 'n2',
    title: 'Alpha needs me',
    status: 'needs-me',
    overrides: { projectId: PROJECT_ALPHA },
  });
  await world.seed({
    id: 'n3',
    title: 'Alpha needs me too',
    status: 'needs-me',
    overrides: { projectId: PROJECT_ALPHA },
  });
  await world.seed({
    id: 'p1',
    title: 'Home proposal',
    status: 'backlog',
    overrides: { proposed: true },
  });
  await world.seed({
    id: 'p2',
    title: 'Alpha proposal',
    status: 'backlog',
    overrides: { proposed: true, projectId: PROJECT_ALPHA },
  });
  await world.seed({
    id: 'p3',
    title: 'Proposal already started',
    status: 'todo',
    overrides: { proposed: true },
  });
  await world.seed({ id: 'b1', title: 'Plain backlog', status: 'backlog' });
  return world;
};

const render = (world: ProjectsWorld) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ check: world.check, clock: frozenClock });
};

describe('navigation counts', () => {
  it.each([
    ['a desktop', false],
    ['a phone', true],
  ])(
    '[web-001] on %s no item carries a count, with tasks needing the owner and proposals',
    async (_name, phone) => {
      media.phone = phone;
      render(await worldWithTasks());
      await screen.findByText('Home needs me');

      const nav = screen.getByRole('navigation', { name: 'Main' });
      expect(
        within(nav)
          .getAllByRole('link')
          .slice(0, 3)
          .map((link) => link.getAttribute('aria-label') ?? link.textContent),
      ).toEqual(['Board', 'List', 'Automation']);
    },
  );
});
