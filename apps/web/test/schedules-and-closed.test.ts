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
import { chooseProject } from './scope.js';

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

    await chooseProject(user, 'Work');

    await waitFor(() => expect(screen.queryByText('Nightly build')).not.toBeInTheDocument());
    expect(await screen.findByText('Weekly report')).toBeInTheDocument();
  });

  it('[web-067] pauses and resumes a schedule', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    const { user } = render('/automation');
    const row = within(await rowOf('Nightly build'));

    await user.click(row.getByRole('button', { name: /^Pause / }));
    await waitFor(() => expect(world.schedules[0]?.paused).toBe(true));
    expect(
      world.writes.filter((write) => write.path === setPausedClientScheduleRoute.path),
    ).toHaveLength(1);

    await user.click(await row.findByRole('button', { name: /^Resume / }));
    await waitFor(() => expect(world.schedules[0]?.paused).toBe(false));
  });

  it('[web-542] a schedule opens to its prompt and its current task from its name', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build', prompt: 'build it' });
    const current = '99999999-9999-4999-8999-999999999999';
    world.schedules = world.schedules.map((entry) => ({ ...entry, occurrenceTaskId: current }));
    const { user } = render('/automation');
    await rowOf('Nightly build');
    expect(screen.queryByText('build it')).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Nightly build' }));

    expect(await screen.findByText('build it')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Nightly build' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Current task' })).toHaveAttribute(
      'href',
      `/tasks/${current}`,
    );

    await user.click(screen.getByRole('link', { name: 'Schedules' }));
    await rowOf('Nightly build');
    expect(screen.queryByText('build it')).not.toBeInTheDocument();
  });

  it('[web-542] an opened schedule lists its own tasks, and Current task only when that task is not among them', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    await world.seedSchedule({ id: SECOND, title: 'Weekly report' });
    await world.seed({
      id: 'n1',
      title: 'Build today',
      status: 'running',
      overrides: { scheduleId: FIRST },
    });
    await world.seed({ id: 'w1', title: 'Report today', overrides: { scheduleId: SECOND } });
    await world.seed({ id: 'x1', title: 'Unrelated chore' });
    world.schedules = world.schedules.map((entry) =>
      entry.id === FIRST ? { ...entry, occurrenceTaskId: 'n1' } : entry,
    );
    const { user } = render('/automation');
    await rowOf('Nightly build');

    await user.click(screen.getByRole('link', { name: 'Nightly build' }));
    await screen.findByRole('heading', { level: 1, name: 'Nightly build' });

    const list = within(await screen.findByRole('list', { name: 'Tasks of Nightly build' }));
    expect(list.getAllByRole('link').map((link) => link.textContent)).toEqual(['Build today']);
    expect(list.getByRole('link')).toHaveAttribute('href', '/tasks/n1');
    expect(list.getByText('Running')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Current task' })).not.toBeInTheDocument();
  });

  it('[web-542] an opened schedule with no task in the list says there are no open tasks', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    await world.seed({ id: 'x1', title: 'Unrelated chore' });
    const { user } = render('/automation');
    await rowOf('Nightly build');

    await user.click(screen.getByRole('link', { name: 'Nightly build' }));
    await screen.findByRole('heading', { level: 1, name: 'Nightly build' });

    expect(await screen.findByText('No open tasks.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Tasks of Nightly build' })).not.toBeInTheDocument();
    expect(screen.queryByText('Unrelated chore')).not.toBeInTheDocument();
  });

  it('[web-542] a task list that could not be loaded is said in the opened schedule, with Try again', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    await world.seed({ id: 'n1', title: 'Build today', overrides: { scheduleId: FIRST } });
    world.failing.add('task-list');
    const { user } = render('/automation');
    await rowOf('Nightly build');
    await user.click(screen.getByRole('link', { name: 'Nightly build' }));
    await screen.findByRole('heading', { level: 1, name: 'Nightly build' });

    expect(await screen.findByText('The tasks could not be loaded.')).toBeInTheDocument();
    world.failing.delete('task-list');
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('link', { name: 'Build today' })).toBeInTheDocument();
    expect(screen.queryByText('The tasks could not be loaded.')).not.toBeInTheDocument();
  });

  it('[web-067] deletes a schedule only after the confirmation', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    const { user } = render('/automation');
    await user.click(
      within(await rowOf('Nightly build')).getByRole('button', { name: /^Delete / }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(world.writes).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.queryByText('Nightly build')).not.toBeInTheDocument());
    expect(world.writes.map((write) => write.path)).toEqual([removeClientScheduleRoute.path]);
  });

  it.each([
    ['the next row', 'First', 'Delete Second'],
    ['the previous row, after the last one', 'Third', 'Delete Second'],
  ])('[web-067] after a delete the focus goes to %s', async (_, title, focused) => {
    await world.seedSchedule({ id: FIRST, title: 'First' });
    await world.seedSchedule({ id: SECOND, title: 'Second' });
    await world.seedSchedule({ id: 'sched-third', title: 'Third' });
    const { user } = render('/automation');
    await user.click(within(await rowOf(title)).getByRole('button', { name: /^Delete / }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }),
    );

    await waitFor(() => expect(screen.getByRole('button', { name: focused })).toHaveFocus());
    expect(screen.queryByText(title)).not.toBeInTheDocument();
  });

  it('[web-067] after the only schedule is deleted the focus goes to New schedule', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    const { user } = render('/automation');
    await user.click(
      within(await rowOf('Nightly build')).getByRole('button', { name: /^Delete / }),
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }),
    );

    await waitFor(() => expect(screen.getByRole('button', { name: 'New schedule' })).toHaveFocus());
  });

  it('[web-067] shows the icon of a schedule before its name, unsealed', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build', icon: '🌙' });
    render('/automation');

    const row = await rowOf('Nightly build');
    await waitFor(() => expect(row).toHaveTextContent('🌙Nightly build'));
  });

  it('[web-067] shows no count while there is no schedule', async () => {
    render('/automation');

    expect(
      await screen.findByText(/^(There are no schedules|No schedules in )/, undefined, {
        timeout: 3000,
      }),
    ).toBeInTheDocument();
    const section = within(screen.getByRole('region', { name: 'Schedules' }));
    expect(section.queryByText('0')).not.toBeInTheDocument();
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

    await user.click(within(row).getByRole('button', { name: /^Pause / }));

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
    await user.click(
      within(await rowOf('Nightly build')).getByRole('button', { name: /^Delete / }),
    );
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
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: /^Edit / }));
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

  it('[web-131] picks the priority from its segments and sends it', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    const { user } = render('/automation');
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: /^Edit / }));
    const dialog = within(await screen.findByRole('dialog'));

    const list = within(dialog.getByRole('radiogroup', { name: 'Priority' }));
    expect(list.getAllByRole('radio').map((option) => option.getAttribute('value'))).toEqual([
      'urgent',
      'high',
      'normal',
      'low',
    ]);
    expect(list.getByRole('radio', { name: 'Normal' })).toBeChecked();
    await user.click(list.getByRole('radio', { name: 'High' }));
    expect(list.getByRole('radio', { name: 'High' })).toBeChecked();
    await user.click(dialog.getByRole('button', { name: 'Save schedule' }));

    await waitFor(() =>
      expect(world.writes.some((write) => write.path === updateClientScheduleRoute.path)).toBe(
        true,
      ),
    );
    const sent = world.writes.find((write) => write.path === updateClientScheduleRoute.path)?.body;
    expect(sent?.priority).toBe('high');
  });

  const editNightly = async (fields: object) => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build', icon: '🌙' });
    world.schedules = world.schedules.map((entry) => ({ ...entry, ...fields }));
    const { user } = render('/automation');
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: /^Edit / }));
    const dialog = within(await screen.findByRole('dialog'));
    const save = async () => {
      await user.click(dialog.getByRole('button', { name: 'Save schedule' }));
      const sent = () =>
        world.writes.find((write) => write.path === updateClientScheduleRoute.path)?.body;
      await waitFor(() => expect(sent()).toBeDefined());
      return sent();
    };
    return { user, dialog, save };
  };

  it('[web-576] Edit schedule sends a new interval, start, last day, limit, model and effort', async () => {
    const { user, dialog, save } = await editNightly({ everyMs: 6 * 3_600_000 });
    const type = async (label: string, text: string) => {
      const field = dialog.getByLabelText(label);
      await user.clear(field);
      await user.type(field, text);
    };

    expect(dialog.getByLabelText('Every')).toHaveValue('6');
    expect(dialog.getByLabelText('Unit')).toHaveValue('h');
    await type('Every', '2');
    await user.selectOptions(dialog.getByLabelText('Unit'), 'd');
    await type('Starts', '2027-01-05T07:30');
    await user.click(dialog.getByRole('radio', { name: 'On …' }));
    await type('Last day', '2027-02-28');
    await type('Max at once', '2');
    await user.selectOptions(dialog.getByLabelText('Model'), 'haiku');
    await user.selectOptions(dialog.getByLabelText('Effort'), 'low');

    expect(await save()).toMatchObject({
      repeat: { everyMs: 2 * 86_400_000 },
      at: new Date('2027-01-05T07:30').toISOString(),
      until: new Date('2027-02-28T23:59:59.999').toISOString(),
      runsLeft: null,
      maxConcurrent: 2,
      model: 'haiku',
      effort: 'low',
    });
  });

  it('[web-576] an edit that leaves the timing alone sends the end as it was, and no new start', async () => {
    const { save } = await editNightly({
      remaining: 3,
      until: '2027-01-31T12:00:00.000Z',
      occurrenceTaskId: '99999999-9999-4999-8999-999999999999',
    });

    const sent = await save();

    expect(sent).toMatchObject({ runsLeft: 4, until: '2027-01-31T12:00:00.000Z' });
    expect(sent).not.toHaveProperty('at');
    expect(sent?.icon).toBe(world.schedules[0]?.icon);
  });

  it('[web-576] a number out of range is said under its field and nothing is written', async () => {
    const { user, dialog } = await editNightly({});

    await user.clear(dialog.getByLabelText('Every'));
    await user.click(dialog.getByRole('radio', { name: 'After … runs' }));
    await user.type(dialog.getByLabelText('Max at once'), 'many');
    await user.click(dialog.getByRole('button', { name: 'Save schedule' }));

    expect(dialog.getByText('Give a whole number, up to 10 years.')).toBeInTheDocument();
    expect(dialog.getByText('Give a whole number of runs.')).toBeInTheDocument();
    expect(dialog.getByLabelText('Max at once')).toBeInvalid();
    expect(world.writes).toHaveLength(0);
  });

  it('[web-576] a schedule on a cron rule shows the rule as text and keeps it on save', async () => {
    const { dialog, save } = await editNightly({
      everyMs: null,
      cron: '0 9 * * 1-5',
      timezone: 'Europe/Lisbon',
    });

    expect(dialog.queryByLabelText('Every')).not.toBeInTheDocument();
    expect(dialog.getByText('0 9 * * 1-5 (Europe/Lisbon)')).toBeInTheDocument();
    expect((await save())?.repeat).toEqual({ cron: '0 9 * * 1-5', timezone: 'Europe/Lisbon' });
  });

  it('[web-131] turns auto-done on with the labelled switch and sends it', async () => {
    await world.seedSchedule({ id: FIRST, title: 'Nightly build' });
    const { user } = render('/automation');
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: /^Edit / }));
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
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: /^Edit / }));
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
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: /^Edit / }));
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
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: /^Edit / }));
    let dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Prompt'), ' and test');
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: /^Edit / }));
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
    await user.click(within(await rowOf('Nightly build')).getByRole('button', { name: /^Edit / }));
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

  it('[web-638] moving the schedule to another project frees its folder and sends the project', async () => {
    world.features = [...world.features, 'schedule-project'];
    const { user } = render('/automation');
    const form = await openForm(user);
    const field = await form.findByRole('combobox', { name: 'Project' });

    await user.selectOptions(field, 'Work');
    expect(field).toHaveAccessibleDescription('A task that already started stays in its project.');
    await user.selectOptions(field, 'Home');
    expect(await form.findByRole('combobox', { name: /^Runs on: mac-mini/ })).toBeInTheDocument();
    expect(field).not.toHaveAccessibleDescription();

    world.directories = [
      { id: LAPTOP_CODE, path: '~/code/rumo', machine: 'laptop', projectId: PROJECT_WORK },
    ];
    await user.selectOptions(field, 'Work');
    expect(
      await form.findByRole('combobox', { name: /^Runs on: Any machine/ }),
    ).toBeInTheDocument();
    await user.click(form.getByRole('button', { name: 'Save schedule' }));

    expect(await sentUpdate()).toMatchObject({ projectId: PROJECT_WORK, place: null });
  });

  it('[web-638] the project reads as text where the server cannot move a schedule, and is not sent', async () => {
    const { user } = render('/automation');
    const form = await openForm(user);
    expect(await form.findByText('Home')).toBeInTheDocument();
    expect(form.queryByRole('combobox', { name: 'Project' })).not.toBeInTheDocument();
    await user.click(form.getByRole('button', { name: 'Save schedule' }));
    expect(await sentUpdate()).not.toHaveProperty('projectId');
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
