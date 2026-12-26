import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { frozenClock } from './board-world.js';
import { rowOf } from './page-helpers.js';
import { PROJECT_ALPHA, PROJECT_HOME_ID, ProjectsWorld } from './projects-world.js';
import { renderApp } from './render.js';
import { DIRECTORY_REPO } from './task-world.js';

let world: ProjectsWorld;

const render = (path: string) => {
  vi.stubGlobal('fetch', world.fetch);
  return renderApp({ path, check: world.check, clock: frozenClock });
};

beforeEach(async () => {
  world = new ProjectsWorld({ session: 'not-required' });
  world.features = ['projects', 'directories', 'project-directories', 'schedules'];
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: '🚀', isDefault: false },
  ]);
  world.projects = [
    { id: PROJECT_HOME_ID, name: 'Home' },
    { id: PROJECT_ALPHA, name: 'Alpha' },
  ];
  world.machines = [{ name: 'mac-mini', clientStatus: 'current' }];
  world.directories = [
    { id: DIRECTORY_REPO, path: '/work/rumo', machine: 'mac-mini', projectId: PROJECT_ALPHA },
  ];
  await world.seedSchedule({
    id: 'nightly',
    title: 'Nightly audit',
    icon: '🌙',
    projectId: PROJECT_ALPHA,
    machine: 'mac-mini',
    directoryId: DIRECTORY_REPO,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the icons of schedules and projects', () => {
  it('shows the icon of a schedule on the project page and on the machine page', async () => {
    const first = render(`/settings/projects/${PROJECT_ALPHA}`);
    const listed = await rowOf('Nightly audit');
    await waitFor(() => expect(listed).toHaveTextContent('🌙Nightly audit'));
    first.unmount();

    render('/settings/machines/mac-mini');
    const pinned = await screen.findByRole('button', { name: /Nightly audit/ });
    expect(pinned).toHaveTextContent('🌙Nightly audit');
  });

  it('shows the icon of the project in the pill of a folder', async () => {
    render('/settings/machines/mac-mini');

    const pill = await screen.findByRole('combobox', { name: /Project of \/work\/rumo/ });
    await waitFor(() => expect(pill).toHaveTextContent('🚀'));
  });

  it('shows the icon of the project in the project pill of New task', async () => {
    const { user } = render('/');
    await user.click(await screen.findByRole('button', { name: /^New task/ }));
    const dialog = within(await screen.findByRole('dialog', { name: 'New task' }));
    await user.click(await dialog.findByRole('button', { name: /^Project: / }));
    await user.click(await screen.findByRole('menuitem', { name: 'Alpha' }));

    await waitFor(() =>
      expect(dialog.getByRole('button', { name: 'Project: Alpha' })).toHaveTextContent('🚀Alpha'),
    );
  });
});
