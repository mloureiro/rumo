import {
  removeClientScheduleRoute,
  setPausedClientScheduleRoute,
  updateClientScheduleRoute,
} from '@rumo/contract';
import { bindings, open } from '@rumo/sealing';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OWNER_KEYS, frozenClock } from './board-world.js';
import { toastOf } from './page-helpers.js';
import { PagesWorld } from './pages-world.js';
import { renderApp } from './render.js';
import { DIRECTORY_REPO, PROJECT_WORK } from './task-world.js';

const FIRST = '66666666-6666-4666-8666-666666666661';
const SECOND = '66666666-6666-4666-8666-666666666662';
const LAPTOP_CODE = '77777777-7777-4777-8777-777777777777';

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Automation page, schedules', () => {
  it('[web-067] lists the schedules of all projects and of one project', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    await world.seedSchedule({ id: SECOND, title: 'Weekly report', projectId: PROJECT_WORK });
    const { user } = render('/automation');

    expect(await screen.findByText('Nightly build')).toBeInTheDocument();
    expect(await screen.findByText('Weekly report')).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: /^Project: / }));
    await user.click(await screen.findByRole('menuitem', { name: /^Work( \d+ open tasks?)?$/ }));

    await waitFor(() => expect(screen.queryByText('Nightly build')).not.toBeInTheDocument());
    expect(await screen.findByText('Weekly report')).toBeInTheDocument();
  });

  it('[web-067] pauses and resumes a schedule', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    const { user } = render('/automation');
    const row = within(await rowOf('Nightly build'));

    await user.click(row.getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(world.schedules[0]?.paused).toBe(true));
    expect(
      world.writes.filter((write) => write.path === setPausedClientScheduleRoute.path),
    ).toHaveLength(1);

    await user.click(await row.findByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(world.schedules[0]?.paused).toBe(false));
  });

  it('[web-067] deletes a schedule only after the confirmation', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    const { user } = render('/automation');
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    expect(world.writes).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.queryByText('Nightly build')).not.toBeInTheDocument());
    expect(world.writes.map((write) => write.path)).toEqual([removeClientScheduleRoute.path]);
  });

  it('[web-232] a schedules list that could not be loaded shows a danger notice with Try again, which loads it', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    world.failing.add('schedules-list');
    const { user } = render('/automation');

    const sentence = await screen.findByText('The schedules could not be loaded.');
    expect(sentence.closest('[data-tone]')).toHaveAttribute('data-tone', 'danger');
    world.failing.delete('schedules-list');
    await user.click(
      within(sentence.closest('[data-tone]') as HTMLElement).getByRole('button', {
        name: 'Try again',
      }),
    );

    expect(await screen.findByText('Nightly build')).toBeInTheDocument();
    expect(screen.queryByText('The schedules could not be loaded.')).not.toBeInTheDocument();
  });

  it('[web-230] a refused Pause shows the reason under the schedule row and its toast leaves by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    world.failing.add('schedule-pause');
    const { user } = render('/automation');
    const row = await rowOf('Nightly build');

    await user.click(within(row).getByRole('button', { name: 'Pause' }));

    expect(await within(row).findByRole('alert')).toHaveTextContent(
      'The schedule could not be paused. The server refused it in its current state.',
    );
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    await act(async () => void (await vi.advanceTimersByTimeAsync(6000)));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(within(row).getByRole('alert')).toBeInTheDocument();
  });

  it('[web-230] a refused Delete keeps the dialog open with the reason beside Delete and its toast leaves by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    world.failing.add('schedule-remove');
    const { user } = render('/automation');
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The schedule could not be deleted. The server refused it in its current state.',
    );
    expect(toastOf()).toHaveTextContent(
      'The schedule could not be deleted. The server refused it in its current state.',
    );
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toHaveFocus();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    await act(async () => void (await vi.advanceTimersByTimeAsync(6000)));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('[web-067] edits the title and prompt and seals them for the schedule', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build', prompt: 'build it' });
    const { user } = render('/automation');
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: 'Edit' }));
    const dialog = within(await screen.findByRole('dialog'));

    expect(dialog.getByLabelText('Prompt')).toHaveValue('build it');
    await user.clear(dialog.getByLabelText('Title'));
    await user.type(dialog.getByLabelText('Title'), 'Nightly build v2');
    await user.clear(dialog.getByLabelText('Prompt'));
    await user.type(dialog.getByLabelText('Prompt'), 'build it twice');
    await user.click(dialog.getByRole('button', { name: 'Save schedule' }));

    await waitFor(() =>
      expect(world.writes.some((write) => write.path === updateClientScheduleRoute.path)).toBe(
        true,
      ),
    );
    const sent = world.writes.find((write) => write.path === updateClientScheduleRoute.path)?.body;
    const keys = await OWNER_KEYS;
    expect(await open(keys, bindings.title({ schedule: FIRST }), String(sent?.title))).toBe(
      'Nightly build v2',
    );
    expect(
      await open(
        keys,
        bindings.input({ origin: { schedule: FIRST }, creator: 'user' }),
        String(sent?.input),
      ),
    ).toBe('build it twice');
    expect(sent?.repeat).toEqual({ everyMs: 3_600_000 });
    expect(await screen.findByText('Nightly build v2')).toBeInTheDocument();
  });

  it('[web-131] picks the priority from the segments and sends it', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    const { user } = render('/automation');
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: 'Edit' }));
    const dialog = within(await screen.findByRole('dialog'));

    const group = dialog.getByRole('radiogroup', { name: 'Priority' });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((radio) => radio.parentElement?.textContent),
    ).toEqual(['Urgent', 'High', 'Normal', 'Low']);
    expect(within(group).getByRole('radio', { name: 'Normal' })).toBeChecked();
    await user.click(within(group).getByRole('radio', { name: 'High' }));
    await user.click(dialog.getByRole('button', { name: 'Save schedule' }));

    await waitFor(() =>
      expect(world.writes.some((write) => write.path === updateClientScheduleRoute.path)).toBe(
        true,
      ),
    );
    const sent = world.writes.find((write) => write.path === updateClientScheduleRoute.path)?.body;
    expect(sent?.priority).toBe('high');
  });

  it('[web-131] turns auto-done on with the labelled switch and sends it', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    const { user } = render('/automation');
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: 'Edit' }));
    const dialog = within(await screen.findByRole('dialog'));

    expect(dialog.getByText('Agent may mark it done')).toBeInTheDocument();
    expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument();
    const auto = dialog.getByRole('switch', { name: 'Auto-done' });
    expect(auto).not.toBeChecked();
    await user.click(auto);
    await user.click(dialog.getByRole('button', { name: 'Save schedule' }));

    await waitFor(() =>
      expect(world.writes.some((write) => write.path === updateClientScheduleRoute.path)).toBe(
        true,
      ),
    );
    const sent = world.writes.find((write) => write.path === updateClientScheduleRoute.path)?.body;
    expect(sent?.autoDone).toBe(true);
  });

  it('[web-132] a save answered in the wrong shape shows the sentence and the hint in the dialog', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build', prompt: 'build it' });
    world.failing.add('schedule-shape');
    const { user } = render('/automation');
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: 'Edit' }));
    const dialogElement = await screen.findByRole('dialog');
    const dialog = within(dialogElement);

    await user.click(dialog.getByRole('button', { name: 'Save schedule' }));

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      "The server's answer could not be read. The schedule may have been saved: close this and check its row.",
    );
    expect(dialogElement.textContent).not.toContain('"code"');
    expect(screen.getByRole('dialog', { name: 'Edit schedule' })).toBeInTheDocument();

    await user.clear(dialog.getByLabelText('Title'));
    await user.click(dialog.getByRole('button', { name: 'Save schedule' }));

    expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveAccessibleDescription(
      'Give the schedule a title.',
    );
    expect(dialog.queryByRole('alert')).toBeNull();
  });

  it('[web-132] an empty title is reported under Title, nothing is written and typing clears it', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build', prompt: 'build it' });
    const { user } = render('/automation');
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: 'Edit' }));
    const dialog = within(await screen.findByRole('dialog'));

    await user.clear(dialog.getByLabelText('Title'));
    await user.click(dialog.getByRole('button', { name: 'Save schedule' }));

    const title = dialog.getByRole('textbox', { name: 'Title' });
    expect(title).toBeInvalid();
    expect(title).toHaveAccessibleDescription('Give the schedule a title.');
    expect(world.writes).toHaveLength(0);

    await user.type(title, 'N');
    expect(title).toBeValid();
    expect(dialog.queryByText('Give the schedule a title.')).toBeNull();
  });

  it('[web-064] keeps unsaved schedule text across closing the editor and drops it after saving', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build', prompt: 'build it' });
    const { user } = render('/automation');
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: 'Edit' }));
    let dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Prompt'), ' and test');
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: 'Edit' }));
    dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByLabelText('Prompt')).toHaveValue('build it and test');
    await user.click(dialog.getByRole('button', { name: 'Save schedule' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(Object.keys(localStorage).filter((key) => key.includes(':draft:'))).toEqual([]);
  });

  it('[web-067] says so when the server offers no schedules', async () => {
    world.features = [];
    render('/automation');
    expect(await screen.findByText('This server does not offer schedules.')).toBeInTheDocument();
  });
});

describe('schedule form, Runs on', () => {
  beforeEach(async () => {
    world.features = ['schedules', 'projects', 'directories'];
    world.machines = [
      { name: 'mac-mini', clientStatus: 'current' },
      { name: 'laptop', clientStatus: 'current' },
    ];
    world.directories = [
      { id: DIRECTORY_REPO, path: '~/workspace/rumo', machine: 'mac-mini' },
      { id: LAPTOP_CODE, path: '~/code/rumo', machine: 'laptop' },
    ];
    await world.seedSchedule({
      id: FIRST,
      title: 'Nightly build',
      prompt: 'build it',
      machine: 'mac-mini',
      directoryId: DIRECTORY_REPO,
    });
  });

  const openForm = async (user: ReturnType<typeof render>['user']) => {
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: 'Edit' }));
    return within(await screen.findByRole('dialog'));
  };

  const sentUpdate = async () => {
    await waitFor(() =>
      expect(world.writes.some((write) => write.path === updateClientScheduleRoute.path)).toBe(
        true,
      ),
    );
    return world.writes.find((write) => write.path === updateClientScheduleRoute.path)?.body;
  };

  it('[web-067] moving the schedule to another directory sends the place and reseals the prompt under it', async () => {
    const { user } = render('/automation');
    const form = await openForm(user);

    await user.click(await form.findByRole('combobox', { name: /^Runs on: mac-mini/ }));
    await user.click(await screen.findByRole('option', { name: '~/code/rumo' }));
    await user.click(form.getByRole('button', { name: 'Save schedule' }));

    const sent = await sentUpdate();
    expect(sent?.place).toEqual({ machine: 'laptop', directoryId: LAPTOP_CODE });
    expect(
      await open(
        await OWNER_KEYS,
        bindings.input({ origin: { schedule: FIRST }, creator: 'user', directoryId: LAPTOP_CODE }),
        String(sent?.input),
      ),
    ).toBe('build it');
    expect(await within(await rowOf('Nightly build')).findByText('laptop')).toBeInTheDocument();
  });

  it('[web-067] choosing Any machine unpins the schedule', async () => {
    const { user } = render('/automation');
    const form = await openForm(user);

    await user.click(await form.findByRole('combobox', { name: /^Runs on: mac-mini/ }));
    await user.click(await screen.findByRole('option', { name: /^Any machine/ }));
    await user.click(form.getByRole('button', { name: 'Save schedule' }));

    expect((await sentUpdate())?.place).toBeNull();
    expect(
      await within(await rowOf('Nightly build')).findByText('Any machine'),
    ).toBeInTheDocument();
  });

  it('disables Save schedule while the project has no directory and links to its page', async () => {
    world.directories = [];
    const { user } = render('/automation');
    const form = await openForm(user);

    await form.findByText(/has no directory yet\./);

    expect(form.getByRole('button', { name: 'Save schedule' })).toBeDisabled();
    expect(form.getByRole('link', { name: 'Add a directory' })).toHaveAttribute(
      'href',
      '/settings/projects/11111111-1111-4111-8111-111111111111',
    );
  });

  it('[web-262] disables Save schedule with no machine at all and links to the set-up', async () => {
    world.machines = [];
    const { user } = render('/automation');
    const form = await openForm(user);

    await form.findByText(/No machine is connected yet\./);

    expect(form.getByRole('button', { name: 'Save schedule' })).toBeDisabled();
    expect(form.getByRole('link', { name: 'Add a machine' })).toHaveAttribute('href', '/setup');
  });

  it('disables Save schedule for Any machine nobody can pick a folder for, until one is picked', async () => {
    world.features = ['schedules', 'projects', 'directories', 'project-directories'];
    world.directories = [
      { id: DIRECTORY_REPO, path: '~/workspace/rumo', machine: 'mac-mini' },
      { id: LAPTOP_CODE, path: '~/workspace/docs', machine: 'mac-mini' },
    ];
    world.schedules[0]!.machine = null;
    world.schedules[0]!.directoryId = null;
    const { user } = render('/automation');
    const form = await openForm(user);

    await form.findByText(/No machine can pick a folder for Any machine yet\./);
    expect(form.getByRole('button', { name: 'Save schedule' })).toBeDisabled();

    await user.click(form.getByRole('combobox', { name: /^Runs on/ }));
    await user.click(await screen.findByRole('option', { name: '~/workspace/docs' }));

    await waitFor(() => expect(form.getByRole('button', { name: 'Save schedule' })).toBeEnabled());
  });

  it('[web-067] saving leaves a place the lists no longer show exactly as it was', async () => {
    world.schedules[0]!.machine = 'retired';
    world.schedules[0]!.directoryId = '88888888-8888-4888-8888-888888888888';
    const { user } = render('/automation');
    const form = await openForm(user);
    await form.findByRole('combobox', { name: /^Runs on: retired a directory outside/ });

    await user.click(form.getByRole('button', { name: 'Save schedule' }));

    expect((await sentUpdate())?.place).toEqual({
      machine: 'retired',
      directoryId: '88888888-8888-4888-8888-888888888888',
    });
  });
});

describe('closed page', () => {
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
    render('/closed');

    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Closed tasks' }))
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(['New closed', 'Old closed']),
    );
    const list = screen.getByRole('list', { name: 'Closed tasks' });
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
    const { user } = render('/closed');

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

  it('[web-068] says so when nothing is closed', async () => {
    render('/closed');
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
      render('/closed');

      expect(await rowOf('Tidy the shed')).toHaveTextContent('Home');
      expect(await rowOf('File the invoice')).toHaveTextContent('Work');
    });

    it('[web-068] names no project once one is chosen in the header', async () => {
      const { user } = render('/closed');
      await rowOf('Tidy the shed');

      await user.click(await screen.findByRole('button', { name: /^Project: / }));
      await user.click(await screen.findByRole('menuitem', { name: /^Work( \d+ open tasks?)?$/ }));

      await waitFor(() => expect(screen.queryByText('Tidy the shed')).not.toBeInTheDocument());
      expect(await rowOf('File the invoice')).not.toHaveTextContent('Work');
    });

    it('[web-068] names no project when the server has only one', async () => {
      world.projects = [{ id: '11111111-1111-4111-8111-111111111111', name: 'Home' }];
      render('/closed');

      expect(await rowOf('Tidy the shed')).not.toHaveTextContent('Home');
    });
  });
});
