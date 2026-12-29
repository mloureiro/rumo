import { expect, test, type Locator, type Page } from '@playwright/test';

import { PROJECT_ALPHA, PROJECT_BRAVO, PROJECT_HOME_ID } from '../test/projects-world.js';
import { DIRECTORY_REPO } from '../test/task-world.js';
import {
  PhoneWorld,
  openServers,
  openServersDialogFromGate,
  serve,
  unlock,
  chooseProject,
} from './world.js';

const COLOUR = {
  header: 'Colour',
  question: 'Which colour should the badge use?',
  options: [{ label: 'Red' }, { label: 'Blue' }],
};

async function fitsViewport(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function start(page: Page, world: PhoneWorld, path = '/'): Promise<void> {
  await serve(page.context(), world);
  await page.goto(path);
  await expect(page.getByLabel(/passphrase/i)).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

async function seededWorld(): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seedProjects([
    { id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true },
    { id: PROJECT_ALPHA, name: 'Alpha', icon: null, isDefault: false },
    { id: PROJECT_BRAVO, name: 'Bravo', icon: null, isDefault: false },
  ]);
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  await world.seed({ id: 'task-home', title: 'Home chore', status: 'todo' });
  await world.seed({
    id: 'task-alpha',
    title: 'Alpha chore',
    status: 'todo',
    overrides: { projectId: PROJECT_ALPHA },
  });
  await world.seed({
    id: 'task-bravo',
    title: 'Bravo chore',
    status: 'todo',
    overrides: { projectId: PROJECT_BRAVO },
  });
  await world.seed({ id: 'task-talk', title: 'Talk to me', status: 'needs-me' });
  await world.seed({
    id: 'task-ask',
    title: 'Ask me',
    status: 'needs-me',
    overrides: { openQuestion: true },
  });
  await world.seedNotes('task-talk', [{ id: 'n1', author: 'agent', body: 'Ready for you' }]);
  const asked = {
    id: 'q1',
    author: 'agent' as const,
    kind: 'question' as const,
    body: 'One question',
    questions: [
      {
        header: COLOUR.header,
        question: COLOUR.question,
        options: COLOUR.options.map((option) => ({ label: option.label })),
      },
    ],
  };
  await world.seedNotes('task-ask', [asked]);
  return world;
}

async function chipsWorld(): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  await world.seed({ id: 'blocker', title: 'The blocker', status: 'todo' });
  await world.seed({ id: 'chips', title: 'Chips', status: 'todo', labels: ['alpha'] });
  world.dependencies.set('chips', ['blocker']);
  return world;
}

const chipControls = (page: Page): Locator[] => [
  page.getByRole('button', { name: 'Remove label alpha' }).locator('..'),
  page.getByRole('button', { name: 'Stop waiting for The blocker' }),
  page.getByRole('button', { name: 'New label' }),
  page.getByRole('button', { name: 'Waits for…' }),
];

const bar = (page: Page): Locator => page.getByRole('navigation', { name: 'Main' });

async function openTask(page: Page, title: string): Promise<void> {
  await page.getByRole('link', { name: title }).first().click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

test.describe('destructive actions in menus', () => {
  test('Sign out renders its label and icon in the danger token @desktop', async ({ page }) => {
    const world = new PhoneWorld('none');
    await serve(page.context(), world);
    await page.goto('/');
    await page.getByRole('button', { name: /^sign in with your browser$/i }).click();
    world.approve();
    await unlock(page);
    await expect(page.getByRole('main')).toBeVisible();
    await page.getByRole('button', { name: 'Account', exact: true }).click();
    const item = page.getByRole('menuitem', { name: 'Sign out' });
    const painted = await item.evaluate((element) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--rumo-danger)';
      document.body.append(probe);
      const token = getComputedStyle(probe).color;
      probe.remove();
      const icon = element.querySelector('svg');
      return {
        token,
        label: getComputedStyle(element).color,
        icon: icon === null ? null : getComputedStyle(icon).color,
      };
    });
    expect(painted.label).toBe(painted.token);
    expect(painted.icon).toBe(painted.token);
  });
});

async function painted(
  locator: Locator,
  token: string,
): Promise<{ readonly token: string; readonly label: string }> {
  return locator.evaluate((element, name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    const label = element.querySelector('.mantine-Button-label') ?? element;
    return { token: resolved, label: getComputedStyle(label).color };
  }, token);
}

test.describe('filled and danger buttons', () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`New task draws its label in the on-accent token, ${colorScheme} @desktop`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await start(page, await seededWorld());
      const found = await painted(
        page.locator('header').getByRole('button', { name: 'New task' }),
        '--rumo-text-on-accent',
      );
      expect(found.label).toBe(found.token);
    });

    test(`Delete project draws its label in the danger token, ${colorScheme} @desktop`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await start(page, await seededWorld(), '/settings/projects');
      await page.getByRole('button', { name: 'Delete Alpha' }).click();
      const dialog = page.getByRole('dialog', { name: 'Delete Alpha?' });
      const found = await painted(
        dialog.getByRole('button', { name: 'Delete project' }),
        '--rumo-danger',
      );
      expect(found.label).toBe(found.token);
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
    });
  }
});

test.describe('a failed Delete schedule', () => {
  for (const tag of ['', ' @desktop']) {
    test(`[web-230] keeps focus on Delete with the dialog open and the line beside the buttons${tag}`, async ({
      page,
    }) => {
      const world = await seededWorld();
      await world.seedSchedule({ id: 'sched-1', title: 'Nightly build' });
      world.failing.add('schedule-remove');
      await start(page, world, '/automation');
      await page
        .getByRole('button', { name: /^delete /i })
        .first()
        .click();
      const dialog = page.getByRole('dialog', { name: 'Delete schedule' });
      const confirm = dialog.getByRole('button', { name: 'Delete' });
      await confirm.focus();
      await page.keyboard.press('Enter');

      const line = dialog.getByRole('alert');
      await expect(line).toHaveText(
        'The schedule could not be deleted. The server refused it in its current state.',
      );
      await expect(dialog).toBeVisible();
      await expect(confirm).toBeFocused();
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Delete');
      const lineBox = await line.boundingBox();
      const confirmBox = await confirm.boundingBox();
      expect(lineBox).not.toBeNull();
      expect(confirmBox).not.toBeNull();
      const apart =
        (lineBox?.x ?? 0) + (lineBox?.width ?? 0) <= (confirmBox?.x ?? 0) + 1 ||
        (lineBox?.y ?? 0) + (lineBox?.height ?? 0) <= (confirmBox?.y ?? 0) + 1;
      expect(apart).toBe(true);
    });
  }
});

test.describe('compact header targets', () => {
  test('the header controls are at least 44 px and the header stays one row', async ({ page }) => {
    await start(page, await seededWorld());
    const header = page.locator('header');
    const controls = [
      header.getByRole('button', { name: 'New task' }),
      header.getByRole('button', { name: /^Scope: / }),
    ];
    for (const control of controls) {
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    expect((await header.boundingBox())?.height).toBeLessThan(70);
  });
});

test.describe('phone journeys', () => {
  test('[web-098] the sign in journey completes at the phone viewport', async ({ page }) => {
    const world = new PhoneWorld('none');
    await serve(page.context(), world);
    await page.goto('/');
    const handoff = page.getByRole('button', { name: /^sign in with your browser$/i });
    await expect(handoff).toBeVisible();
    await fitsViewport(page);
    await handoff.click();
    await expect(page.getByRole('status', { name: /waiting for approval/i })).toBeVisible();
    await expect(page.getByText(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/).first()).toBeVisible();
    await fitsViewport(page);
    world.approve();
    await expect(page.getByLabel(/passphrase/i)).toBeVisible({ timeout: 20_000 });
  });

  test('[web-098] the unlock journey completes at the phone viewport', async ({ page }) => {
    const world = await seededWorld();
    await serve(page.context(), world);
    await page.goto('/');
    await expect(page.getByLabel(/passphrase/i)).toBeVisible();
    await fitsViewport(page);
    await unlock(page);
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByText('Home chore').first()).toBeVisible();
  });

  test('[web-098] the board journey completes at the phone viewport', async ({ page }) => {
    await start(page, await seededWorld());
    await expect(bar(page).getByRole('link', { name: 'Board', exact: true })).toBeVisible();
    const card = page.getByText('Talk to me').first();
    await card.scrollIntoViewIfNeeded();
    await expect(card).toBeVisible();
    await fitsViewport(page);
  });

  test('[web-098] the project filter journey completes at the phone viewport', async ({ page }) => {
    await start(page, await seededWorld());
    await chooseProject(page, 'Alpha');
    await expect(page.getByText('Alpha chore').first()).toBeVisible();
    await expect(page.getByText('Bravo chore')).toHaveCount(0);
    await fitsViewport(page);
    await chooseProject(page, 'Bravo');
    await expect(page.getByText('Bravo chore').first()).toBeVisible();
    await expect(page.getByText('Alpha chore')).toHaveCount(0);
  });

  test('[web-098] the task page journey completes at the phone viewport', async ({ page }) => {
    await start(page, await seededWorld());
    await openTask(page, 'Talk to me');
    await expect(page.getByRole('region', { name: 'Task actions' })).toBeInViewport();
    await expect(bar(page)).toHaveCount(0);
    await fitsViewport(page);
  });

  test('[web-098] the reply journey completes at the phone viewport', async ({ page }) => {
    const world = await seededWorld();
    await start(page, world);
    await openTask(page, 'Talk to me');
    const panel = page.getByRole('region', { name: 'Task actions' });
    await panel.getByRole('textbox', { name: 'Reply' }).fill('reply text from the phone');
    await panel.getByRole('button', { name: /^Send( & continue)?$/ }).click();
    await expect.poll(() => world.commands.length).toBeGreaterThan(0);
    await expect(panel.getByRole('textbox', { name: 'Reply' })).toHaveValue('');
  });

  test('[web-098] the answer a question journey completes at the phone viewport', async ({
    page,
  }) => {
    const world = await seededWorld();
    await start(page, world);
    await openTask(page, 'Ask me');
    const form = page.getByRole('group', { name: 'Question' });
    await form
      .getByRole('group', { name: COLOUR.question })
      .getByRole('radio', { name: /Red/ })
      .check();
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await expect.poll(() => world.commands.length).toBeGreaterThan(0);
  });

  test('[web-098] the new task journey completes at the phone viewport', async ({ page }) => {
    const world = await seededWorld();
    world.directories = [
      { id: DIRECTORY_REPO, path: '/work/repo', projectId: PROJECT_HOME_ID, machine: 'laptop' },
    ];
    await start(page, world);
    await page.getByRole('button', { name: /^new task$/i }).click();
    await page.getByLabel(/^prompt$/i).fill('prompt of the phone task');
    await page.getByLabel(/^title( \(optional\))?$/i).fill('Phone task');
    await fitsViewport(page);
    await page.getByRole('button', { name: /^create( task)?$/i }).click();
    await expect.poll(() => world.callsTo('/api/client/tasks/create').length).toBeGreaterThan(0);
  });

  test('[web-098] the Automation journey completes at the phone viewport', async ({ page }) => {
    const world = await seededWorld();
    await world.seedSchedule({ id: 'sched-1', title: 'Nightly build' });
    const ranAt = new Date(Date.now() - 4 * 60_000).toISOString();
    world.feedMachines.push({
      name: 'laptop',
      requests: [],
      text: JSON.stringify({
        feeds: [
          {
            id: 'feed-1',
            name: 'github-issues',
            status: 'idle',
            paused: false,
            integration: 'tools:github',
            action: 'open-issues',
            everyMs: 600_000,
            last: {
              at: ranAt,
              ok: true,
              error: null,
              counts: { listed: 14, created: 2, requeued: 0, rescheduled: 0, closed: 1, failed: 0 },
              tasks: [],
            },
            history: [],
          },
        ],
      }),
    });
    await start(page, world);
    await bar(page)
      .getByRole('link', { name: /^automation$/i })
      .click();
    await expect(page.getByText('Nightly build').first()).toBeVisible();
    await fitsViewport(page);
    await page
      .getByRole('button', { name: /^pause /i })
      .first()
      .click();
    await expect.poll(() => world.schedules[0]?.paused).toBe(true);
    await page
      .getByRole('button', { name: /^resume /i })
      .first()
      .click();
    await expect.poll(() => world.schedules[0]?.paused).toBe(false);

    await page.getByRole('combobox', { name: 'Machine' }).click();
    await page.getByRole('option', { name: 'laptop' }).click();
    await expect(page).toHaveURL(/machine=laptop/);
    await page.getByRole('radiogroup', { name: 'Automation' }).getByText('Feeds').click();
    await expect(page).toHaveURL(/view=feeds/);
    await page.getByRole('button', { name: 'Show runs of github-issues' }).click();
    await expect(page.getByRole('region', { name: 'Runs of github-issues' })).toBeVisible();
    await fitsViewport(page);

    await page.getByRole('button', { name: 'Actions of github-issues' }).click();
    await page.getByRole('menuitem', { name: 'Pause' }).click();
    await expect.poll(() => world.feedRequests).toHaveLength(1);
    await fitsViewport(page);
  });

  test('[web-098] the settings journey completes at the phone viewport', async ({ page }) => {
    await start(page, await seededWorld());
    await bar(page).getByRole('link', { name: 'Account' }).click();
    await page
      .getByRole('main')
      .getByRole('link', { name: /^settings$/i })
      .click();
    const index = page.getByRole('navigation', { name: 'Settings' });
    await expect(index.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await fitsViewport(page);

    await index.getByRole('link', { name: /^machines\b/i }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Machines' })).toBeVisible();
    await expect(page.getByText('laptop').first()).toBeVisible();
    await fitsViewport(page);

    await page.getByRole('main').getByRole('link', { name: 'Settings' }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(index).toBeVisible();
    await fitsViewport(page);

    for (const name of [
      'Account',
      'Encryption',
      'Devices',
      'Notifications',
      'Links',
      'Titles',
      'Agents',
      'Versions',
    ]) {
      await index.getByRole('link', { name: new RegExp(`^${name}\\b`) }).click();
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      await fitsViewport(page);
      await page.getByRole('main').getByRole('link', { name: 'Settings' }).click();
      await expect(index).toBeVisible();
    }
  });

  test('[web-097] the servers dialog and its messages fit the phone viewport without scrolling', async ({
    page,
  }) => {
    await serve(page.context(), await seededWorld());
    const list = await openServersDialogFromGate(page);
    await expect(list).toBeInViewport();
    await list.getByRole('button', { name: 'Add server' }).click();
    const add = page.getByRole('dialog', { name: 'Add server' });
    await expect(add.getByLabel('Name')).toBeFocused();
    await add.getByLabel('Name').fill('Plain http');
    await add.getByLabel('Address').fill('http://lan.example');
    await add.getByRole('button', { name: 'Add server', exact: true }).click();
    await expect(add.getByRole('alert')).toBeInViewport();
    await expect(add.getByRole('alert')).toContainText('Use https.');
    await fitsViewport(page);
  });
});

test.describe('a code block in the conversation', () => {
  test('scrolls inside itself and the task page keeps the phone width', async ({ page }) => {
    const world = await seededWorld();
    await world.seedNotes('task-talk', [
      {
        id: 'n2',
        author: 'agent',
        body: `\`\`\`ts\n${'const status = readStatus(task); '.repeat(8)}\n\`\`\``,
      },
    ]);
    await start(page, world);
    await openTask(page, 'Talk to me');
    await expect(page.locator('.markdown pre')).toBeVisible();
    await fitsViewport(page);
  });
});

test.describe('the middle tier at 768 px', () => {
  test.use({ viewport: { width: 768, height: 900 } });

  test('the Needs me column is reached whole by scrolling the board sideways @desktop', async ({
    page,
  }) => {
    await start(page, await seededWorld());
    const column = page.getByRole('region', { name: /^Needs me/ });
    await column.evaluate((node) => node.scrollIntoView({ inline: 'nearest', block: 'nearest' }));
    const box = await column.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? Number.POSITIVE_INFINITY)).toBeLessThanOrEqual(768);
  });

  test('a schedule line is muted and stays clear of its machine @desktop', async ({ page }) => {
    const world = await seededWorld();
    world.directories = [{ id: DIRECTORY_REPO, path: '~/workspace/rumo', machine: 'laptop' }];
    await world.seedSchedule({
      id: 'sched-1',
      title: 'Nightly build',
      machine: 'laptop',
      directoryId: DIRECTORY_REPO,
    });
    await start(page, world, '/automation');
    const line = page.locator('.rumo-auto-meta').first();
    await expect(line).toBeVisible();
    const found = await painted(line, '--rumo-text-muted');
    expect(found.label).toBe(found.token);
    const path = await page.locator('.rumo-auto-path').first().boundingBox();
    const machine = await page.locator('.rumo-auto-machine').first().boundingBox();
    expect((path?.y ?? 0) + (path?.height ?? Number.POSITIVE_INFINITY)).toBeLessThanOrEqual(
      machine?.y ?? 0,
    );
    const actions = await page.locator('.rumo-auto-actions').first().boundingBox();
    expect((path?.x ?? 0) + (path?.width ?? Number.POSITIVE_INFINITY)).toBeLessThanOrEqual(
      actions?.x ?? 0,
    );
  });
});

test.describe('the schedules table', () => {
  test('[web-542] a schedule directory sits under its machine without overlap @desktop', async ({
    page,
  }) => {
    const world = await seededWorld();
    world.directories = [{ id: DIRECTORY_REPO, path: '~/workspace/rumo', machine: 'laptop' }];
    await world.seedSchedule({
      id: 'sched-1',
      title: 'Nightly build',
      machine: 'laptop',
      directoryId: DIRECTORY_REPO,
    });
    await start(page, world, '/automation');
    await expect(page.locator('.rumo-auto-path').first()).toBeVisible();
    const path = await page.locator('.rumo-auto-path').first().boundingBox();
    const machine = await page.locator('.rumo-auto-machine').first().boundingBox();
    expect(Math.abs((path?.x ?? Number.NaN) - (machine?.x ?? 0))).toBeLessThanOrEqual(1);
    expect((machine?.y ?? Number.NaN) + (machine?.height ?? 0)).toBeLessThanOrEqual(
      (path?.y ?? 0) + 1,
    );
  });
});

test.describe('the running liveness pulse', () => {
  async function runningWorld(): Promise<PhoneWorld> {
    const world = new PhoneWorld();
    const recently = (secondsAgo: number): string =>
      new Date(Date.now() - secondsAgo * 1000).toISOString();
    await world.seed({
      id: 'run-1',
      title: 'First runner',
      status: 'running',
      overrides: { lastActiveAt: recently(60) },
    });
    await world.seed({
      id: 'run-2',
      title: 'Second runner',
      status: 'running',
      overrides: { lastActiveAt: recently(120) },
    });
    return world;
  }

  const animationOf = (locator: Locator): Promise<string> =>
    locator.evaluate((element) => getComputedStyle(element).animationName);

  test('a running card pulses its activity line and holds still under reduced motion', async ({
    page,
  }) => {
    await start(page, await runningWorld());
    const text = page.locator('.rumo-card-why[data-pulse="true"] > .rumo-card-why-text').first();
    await expect(text).toBeVisible();
    expect(await animationOf(text)).toBe('rumo-live-pulse');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await animationOf(text)).toBe('none');
  });

  test('dot and text pulse together and every running card shares one phase @desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await start(page, await runningWorld());
    const slots = page.locator('.rumo-card-why[data-pulse="true"]');
    await expect(slots).toHaveCount(2);
    for (const part of ['.rumo-card-dot', '.rumo-card-why-text']) {
      expect(await animationOf(slots.first().locator(`> ${part}`))).toBe('rumo-live-pulse');
    }
    const starts = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((animation) => (animation as CSSAnimation).animationName === 'rumo-live-pulse')
        .map((animation) => animation.startTime),
    );
    expect(starts).toHaveLength(4);
    expect(new Set(starts).size).toBe(1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await animationOf(slots.first().locator('> .rumo-card-dot'))).toBe('none');
  });

  test('pulses that start after reduced motion turns off join the shared phase @desktop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await start(page, await runningWorld());
    await expect(page.locator('.rumo-card-why[data-pulse="true"]')).toHaveCount(2);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const starts = document
            .getAnimations()
            .filter((animation) => (animation as CSSAnimation).animationName === 'rumo-live-pulse')
            .map((animation) => animation.startTime);
          return starts.length === 4 && new Set(starts).size === 1;
        }),
      )
      .toBe(true);
  });
});

const TARGET = 44;

interface Undersized {
  readonly target: string;
  readonly width: number;
  readonly height: number;
}

async function undersizedTargets(page: Page): Promise<readonly Undersized[]> {
  return page.evaluate((minimum) => {
    const controls = document.querySelectorAll(
      [
        'button',
        '[role=menuitem]',
        '[role=option]',
        '[role=switch]',
        '[role=combobox]',
        'input:not([type=hidden], [type=file])',
        'textarea',
        'select',
      ].join(','),
    );
    const toggled = (control: Element): boolean =>
      control.getAttribute('role') === 'switch' ||
      (control instanceof HTMLInputElement && ['checkbox', 'radio'].includes(control.type));
    const reachOf = (
      control: Element,
      before: 'top' | 'left',
      after: 'bottom' | 'right',
    ): number => {
      const style = getComputedStyle(control, '::after');
      if (style.content === 'none' || style.position !== 'absolute') return 0;
      return Math.max(0, -Number.parseFloat(style[before]) - Number.parseFloat(style[after]));
    };
    const boxOf = (control: Element): Element => {
      const host = control.closest('.rumo-task-option-row, .rumo-composer-field');
      if (host !== null) return host;
      if (toggled(control)) return control.closest('label, [class*="-body"]') ?? control;
      let parent = control.parentElement;
      for (let depth = 0; depth < 3 && parent !== null; depth += 1) {
        if ([...parent.classList].some((name) => /^mantine-\w+-input$/.test(name))) return parent;
        parent = parent.parentElement;
      }
      return control;
    };
    const found: Undersized[] = [];
    for (const control of controls) {
      if (control.closest('[aria-hidden=true], [inert]') !== null) continue;
      const row = boxOf(control);
      if (!row.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const box = row.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const field = !toggled(control) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(control.tagName);
      const iconOnly = !field && (control.textContent ?? '').trim() === '' && row === control;
      const short = box.height + reachOf(row, 'top', 'bottom') < minimum - 0.01;
      const narrow = iconOnly && box.width + reachOf(row, 'left', 'right') < minimum - 0.01;
      if (short || narrow) {
        const name = control.getAttribute('aria-label') ?? (control.textContent ?? '').trim();
        found.push({
          target: `${control.tagName.toLowerCase()}.${control.className} "${name.slice(0, 40)}"`,
          width: Math.round(box.width * 10) / 10,
          height: Math.round(box.height * 10) / 10,
        });
      }
    }
    return found;
  }, TARGET);
}

async function proposalWorld(): Promise<PhoneWorld> {
  const world = await seededWorld();
  await world.seed({
    id: 'task-proposal',
    title: 'Proposed work',
    status: 'backlog',
    prompt: 'Prompt of the proposed work',
    overrides: { createdBy: 'agent', proposed: true },
  });
  await world.seed({ id: 'task-parked', title: 'Parked work', status: 'backlog' });
  return world;
}

async function automationWorld(): Promise<PhoneWorld> {
  const world = await seededWorld();
  world.machines = [
    { name: 'laptop', clientStatus: 'current' },
    { name: 'mac-mini', clientStatus: 'current' },
  ];
  await world.seedSchedule({ id: 'sched-1', title: 'Nightly build' });
  world.feedMachines.push({
    name: 'laptop',
    requests: [],
    text: JSON.stringify({
      feeds: [
        {
          id: 'feed-1',
          name: 'github-issues',
          status: 'idle',
          paused: false,
          integration: 'tools:github',
          action: 'open-issues',
          everyMs: 600_000,
          last: null,
          history: [],
        },
      ],
    }),
  });
  return world;
}

async function pickerWorld(): Promise<PhoneWorld> {
  const world = await seededWorld();
  world.catalogs = [
    { name: 'laptop', catalog: JSON.stringify({ lanes: [{ name: 'fast' }, { name: 'slow' }] }) },
  ];
  world.sharedAgents = {
    version: 2,
    text: JSON.stringify({ agents: [{ name: 'reviewer' }, { name: 'architect' }] }),
  };
  return world;
}

async function settingsWorld(): Promise<PhoneWorld> {
  const world = await seededWorld();
  await world.setDocument(
    'links',
    JSON.stringify({
      version: 1,
      rules: [{ pattern: 'ABS-(\\d+)', url: 'https://tickets.example/ABS-$1' }],
    }),
  );
  await world.setDocument(
    'titles',
    JSON.stringify({ version: 1, rules: [{ pattern: '^bug', icon: '🐛' }] }),
  );
  return world;
}

async function settled(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        // A popup sits at opacity 0 for a frame before its transition is created, so an
        // immediate animation check can pass while the popup is still unmeasurable.
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
            .filter((animation) => animation.playState === 'running').length,
      ),
    )
    .toBe(0);
}

async function expectTouchSized(page: Page): Promise<void> {
  await settled(page);
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(1);
  expect.soft(await undersizedTargets(page)).toEqual([]);
}

for (const width of [375, 768]) {
  test.describe(`44 px targets at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('[web-127] the board, a reply and a question page meet the target', async ({ page }) => {
      await start(page, await seededWorld());
      expect.soft(await undersizedTargets(page)).toEqual([]);
      await openTask(page, 'Talk to me');
      await expect(page.getByRole('textbox', { name: 'Reply' })).toBeVisible();
      expect(await undersizedTargets(page)).toEqual([]);
      await page.goBack();
      await openTask(page, 'Ask me');
      await expect(page.getByRole('group', { name: 'Question' })).toBeVisible();
      expect(await undersizedTargets(page)).toEqual([]);
    });

    test('[web-127] List with its proposals and Undo notice meets the target', async ({ page }) => {
      await start(page, await proposalWorld(), '/list');
      const row = page.getByRole('listitem', { name: /^Proposed work/ });
      await expect(row).toBeVisible();
      expect(await undersizedTargets(page)).toEqual([]);
      await row.getByRole('button', { name: 'Discard' }).click();
      await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
      await expectTouchSized(page);
    });

    test('[web-127] [web-138] New task with More options and its lists open meets the target', async ({
      page,
    }) => {
      const world = await pickerWorld();
      world.machines = [{ name: 'laptop', clientStatus: 'current', checksIn: true }];
      world.onlineWithinSeconds = 270;
      world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo', projectId: PROJECT_HOME_ID }];
      await start(page, world);
      await page.getByRole('button', { name: /^new task$/i }).click();
      await page
        .getByRole('button', { name: /more options/i })
        .first()
        .click();
      await expectTouchSized(page);
      for (const list of ['Agent', 'Lane']) {
        await page.getByRole('combobox', { name: list }).click();
        await expect(page.getByRole('listbox')).toBeVisible();
        await expectTouchSized(page);
        await page.keyboard.press('Escape');
      }
      await page
        .getByRole('dialog')
        .getByRole('button', { name: /^Project:/ })
        .click();
      await expect(page.getByRole('menuitem', { name: 'Alpha' })).toBeVisible();
      await expectTouchSized(page);
      await page.keyboard.press('Escape');
      await page.getByRole('combobox', { name: /^Runs on/ }).click();
      await expect(page.getByRole('option', { name: /\/work\/repo/ })).toBeVisible();
      await expectTouchSized(page);
    });

    test('[web-127] the Runs tab run selector and an expanded tool call meet the target', async ({
      page,
    }) => {
      const world = await seededWorld();
      await world.seedRun('task-home', 'run-first-0001', [
        { seq: 0, kind: 'text', data: { type: 'text', text: 'First run answer' } },
      ]);
      await world.seedRun('task-home', 'run-second-0002', [
        { seq: 0, kind: 'tool_use', data: { id: 'tu1', name: 'Read', input: { path: '/a' } } },
        { seq: 1, kind: 'tool_result', data: { toolUseId: 'tu1' }, output: 'Read output' },
      ]);
      await start(page, world);
      await openTask(page, 'Home chore');
      await page.getByRole('button', { name: 'Task actions menu' }).first().click();
      await page.getByRole('menuitem', { name: 'Transcript' }).click();
      const drawer = page.getByRole('region', { name: 'Runs' });
      await expect(
        drawer.getByRole('list', { name: 'Recorded runs' }).getByRole('button'),
      ).toHaveCount(2);
      const toolCall = drawer.getByRole('button', { name: /Read/ });
      await toolCall.click();
      await drawer.getByRole('button', { name: /^Output/ }).click();
      await expect(drawer.getByText('Read output')).toBeVisible();
      await expectTouchSized(page);
    });

    test('[web-138] the Unlock passphrase field meets the target', async ({ page }) => {
      await serve(page.context(), await seededWorld());
      await page.goto('/');
      await expect(page.getByLabel(/passphrase/i)).toBeVisible();
      await expectTouchSized(page);
    });

    test('[web-154] a Labels chip, a task waited for, New label and Waits for… meet the target', async ({
      page,
    }) => {
      await start(page, await chipsWorld(), '/tasks/chips?tab=details');
      for (const control of chipControls(page)) {
        await expect(control).toBeVisible();
      }
      await expectTouchSized(page);
    });

    test('[web-127] a detail pill with its options open meets the target', async ({ page }) => {
      await start(page, await seededWorld());
      await openTask(page, 'Talk to me');
      await page.getByRole('link', { name: 'Details' }).click();
      await page.getByRole('main').getByText('Normal', { exact: true }).first().click();
      await expect(page.getByRole('option', { name: 'Urgent' })).toBeVisible();
      await expectTouchSized(page);
    });

    test('[web-127] [web-138] Automation, its machine filter and Edit schedule meet the target', async ({
      page,
    }) => {
      await start(page, await automationWorld(), '/automation');
      await expect(page.getByRole('button', { name: /^Edit / }).first()).toBeVisible();
      await expectTouchSized(page);
      await page.locator('.rumo-auto-pill').first().click();
      await expect(page.getByRole('listbox')).toBeVisible();
      await expectTouchSized(page);
      await page.keyboard.press('Escape');
      await page
        .getByRole('button', { name: /^Edit / })
        .first()
        .click();
      await expect(page.getByRole('dialog', { name: 'Edit schedule' })).toBeVisible();
      await expectTouchSized(page);
      await page.goto('/automation?view=feeds');
      await expect(page.getByRole('button', { name: 'Show runs of github-issues' })).toBeVisible();
      await expectTouchSized(page);
    });

    test('[web-138] the Settings forms, Add machine and Edit prompt meet the target', async ({
      page,
    }) => {
      await start(page, await settingsWorld(), '/settings/encryption');
      await expect(page.getByRole('heading', { level: 1, name: 'Encryption' })).toBeVisible();
      await expectTouchSized(page);
      for (const [path, heading] of [
        ['/settings/links', 'Links'],
        ['/settings/titles', 'Titles'],
      ] as const) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
        await expect(page.getByLabel('Pattern 1')).toBeVisible();
        await expectTouchSized(page);
      }
      await page.goto('/settings/machines');
      await page.getByRole('button', { name: /^add machine$/i }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectTouchSized(page);
      await page.goto('/');
      await openTask(page, 'Home chore');
      const direct = page.getByRole('main').getByRole('button', { name: 'Edit prompt' });
      if (await direct.isVisible()) {
        await direct.click();
      } else {
        await page.getByRole('button', { name: 'Task actions menu' }).first().click();
        await page.getByRole('menuitem', { name: /edit prompt/i }).click();
      }
      await expect(page.getByRole('dialog', { name: 'Edit prompt' })).toBeVisible();
      await expectTouchSized(page);
    });

    test('[web-127] [web-138] the task page Details, Labels, Add and Rename meet the target', async ({
      page,
    }) => {
      await start(page, await seededWorld());
      await openTask(page, 'Home chore');
      await page.getByRole('link', { name: 'Details' }).click();
      await page.getByRole('combobox', { name: /^Lane:/ }).click();
      await page.getByRole('option', { name: 'Other lane…' }).click();
      await expect(page.getByRole('textbox', { name: 'Lane' })).toBeVisible();
      const add = page.getByRole('button', { name: 'New label' });
      await expect(add).toBeVisible();
      await expectTouchSized(page);
      await add.click();
      await expect(page.getByRole('textbox', { name: 'New label' })).toBeVisible();
      await expectTouchSized(page);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Task actions menu' }).first().click();
      await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
      await expectTouchSized(page);
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      await expect(page.getByRole('textbox', { name: 'Title' })).toBeVisible();
      await expectTouchSized(page);
      await page.getByRole('button', { name: 'Cancel' }).click();
      await page.getByRole('button', { name: /task icon/i }).click();
      const tile = page.locator('.rumo-icon-tile').first();
      await expect(tile).toBeVisible();
      await expectTouchSized(page);
      const box = await tile.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    });

    test('[web-138] the project rename field meets the target', async ({ page }) => {
      await start(page, await seededWorld(), '/settings/projects');
      if (width === 375) {
        await page
          .getByRole('button', { name: /^actions of /i })
          .first()
          .click();
        await page.getByRole('menuitem', { name: 'Rename' }).click();
      } else {
        await page
          .getByRole('button', { name: /^rename /i })
          .first()
          .click();
      }
      await expect(page.locator('input.rumo-project-input')).toBeVisible();
      await expectTouchSized(page);
    });

    test('[web-127] the Account page and the Servers page meet the target', async ({ page }) => {
      await start(page, await seededWorld());
      await bar(page).getByRole('link', { name: 'Account' }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible();
      await expectTouchSized(page);
      await openServers(page);
      await expect(page.getByRole('list', { name: 'Servers' })).toBeVisible();
      await expectTouchSized(page);
    });

    test('[web-127] Settings pages meet the target', async ({ page }) => {
      await start(page, await seededWorld(), '/settings/machines');
      await expect(page.getByRole('heading', { level: 1, name: 'Machines' })).toBeVisible();
      expect(await undersizedTargets(page)).toEqual([]);
      await page.goto('/settings/notifications');
      await expect(page.getByRole('heading', { level: 1, name: 'Notifications' })).toBeVisible();
      expect(await undersizedTargets(page)).toEqual([]);
    });
  });
}

test.describe('the two kinds of chip', () => {
  for (const tag of ['', ' @desktop']) {
    test(`[web-234] New task's summary chip is 22 px tall and a task page label chip keeps its look${tag}`, async ({
      page,
    }) => {
      await start(page, await chipsWorld(), '/tasks/chips?tab=details');
      await expect(page.getByRole('heading', { name: 'Chips' })).toBeVisible();
      const desktop = await page.evaluate(() => matchMedia('(min-width: 75em)').matches);
      const label = page.getByRole('button', { name: 'Remove label alpha' }).locator('..');
      await expect(label).toBeVisible();
      expect(
        await label.evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            height: element.getBoundingClientRect().height,
            fontWeight: style.fontWeight,
            fontSize: style.fontSize,
            whiteSpace: style.whiteSpace,
            padding: style.padding,
            gap: style.columnGap,
          };
        }),
      ).toEqual({
        height: desktop ? 24 : 28,
        fontWeight: '500',
        fontSize: '12px',
        whiteSpace: 'nowrap',
        padding: '0px 3px 0px 9px',
        gap: '4px',
      });

      await page.locator('header').getByRole('button', { name: 'New task' }).click();
      const dialog = page.getByRole('dialog', { name: 'New task' });
      await dialog.getByRole('button', { name: 'More options' }).click();
      const labels = dialog.getByRole('combobox', { name: 'Labels' });
      await labels.fill('beta');
      await labels.press('Enter');
      await dialog.getByRole('button', { name: 'More options' }).click();
      const summary = dialog.locator('.rumo-more-summary > span').first();
      await expect(summary).toContainText('beta');
      expect((await summary.boundingBox())?.height).toBe(22);
    });
  }
});

test.describe('targets at the desktop width', () => {
  test('[web-154] a Labels chip, a task waited for, New label and Waits for… keep the badge height @desktop', async ({
    page,
  }) => {
    await start(page, await chipsWorld(), '/tasks/chips?tab=details');
    for (const control of chipControls(page)) {
      await expect(control).toBeVisible();
      expect((await control.boundingBox())?.height).toBeLessThanOrEqual(26);
    }
  });

  test('[web-127] a Mark done button keeps the control height @desktop', async ({ page }) => {
    await start(page, await seededWorld());
    await openTask(page, 'Talk to me');
    const button = page.getByRole('button', { name: 'Mark done' });
    await expect(button).toBeVisible();
    expect((await button.boundingBox())?.height).toBe(34);
  });

  test('[web-127] [web-138] a text input and a pill option keep their control height @desktop', async ({
    page,
  }) => {
    await serve(page.context(), await seededWorld());
    await page.goto('/');
    const passphrase = page.getByLabel(/passphrase/i);
    await expect(passphrase).toBeVisible();
    expect((await passphrase.boundingBox())?.height).toBe(34);
    await unlock(page);
    await expect(page.getByRole('main')).toBeVisible();
    await openTask(page, 'Talk to me');
    await page.getByRole('main').getByText('Normal', { exact: true }).first().click();
    const option = page.getByRole('option', { name: 'Urgent' });
    await expect(option).toBeVisible();
    expect((await option.boundingBox())?.height).toBe(34);
  });
});
