import { BOARD_EXPORT_FORMAT, BOARD_EXPORT_VERSION } from '@rumo/contract';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { accountRecord } from '../test/account-rows.js';
import { OWNER_KEYS } from '../test/board-world.js';
import { DIRECTORY_REPO } from '../test/task-world.js';
import { PhoneWorld, openNewProjectFromScope, serve, unlock } from './world.js';

type Property =
  | 'color'
  | 'backgroundColor'
  | 'borderTopColor'
  | 'borderTopWidth'
  | 'boxShadow'
  | 'pointerEvents'
  | 'opacity';

async function tokenValue(page: Page, property: Property, value: string): Promise<string> {
  return page.evaluate(
    ([name, css]) => {
      const probe = document.createElement('span');
      probe.style.setProperty(name, css);
      document.body.append(probe);
      const resolved = getComputedStyle(probe).getPropertyValue(name);
      probe.remove();
      return resolved;
    },
    [property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`), value] as const,
  );
}

async function computed(locator: Locator, property: Property): Promise<string> {
  return locator.evaluate(
    (element, name) =>
      getComputedStyle(element).getPropertyValue(
        name.replace(/[A-Z]/g, (l) => `-${l.toLowerCase()}`),
      ),
    property,
  );
}

async function start(page: Page, world: PhoneWorld): Promise<void> {
  await serve(page.context(), world);
  await page.goto('/');
  await expect(page.getByLabel(/passphrase/i)).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

async function controlsWorld(): Promise<PhoneWorld> {
  const world = new PhoneWorld();
  world.machines = [{ name: 'laptop', clientStatus: 'current', checksIn: true }];
  world.onlineWithinSeconds = 270;
  world.directories = [{ id: DIRECTORY_REPO, path: '/work/repo', machine: 'laptop' }];
  world.catalogs = [{ name: 'laptop', catalog: JSON.stringify({ lanes: [{ name: 'fast' }] }) }];
  const blockers = Array.from({ length: 20 }, (_, index) => `blocker-${index + 1}`);
  for (const id of blockers) await world.seed({ id, title: `Blocker ${id}`, status: 'todo' });
  await world.seed({ id: 'full', title: 'Waits for twenty', status: 'todo' });
  world.dependencies.set('full', blockers);
  await world.seed({ id: 'busy', title: 'Busy task', status: 'running' });
  await world.seed({ id: 'plain', title: 'Plain task', status: 'todo' });
  await world.seed({
    id: 'proposal',
    title: 'Blocked proposal',
    status: 'backlog',
    prompt: 'Do the proposal',
    overrides: { createdBy: 'agent', proposed: true },
  });
  world.dependencies.set('proposal', ['blocker-1']);
  return world;
}

async function openAt(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByLabel(/passphrase/i)).toBeVisible();
  await unlock(page);
  await expect(page.getByRole('main')).toBeVisible();
}

async function moveTo(page: Page, path: string): Promise<void> {
  await page.evaluate((target) => {
    history.pushState(null, '', target);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
}

async function openSettings(page: Page): Promise<Locator> {
  await page.getByRole('banner').first().getByRole('link', { name: 'Settings' }).click();
  const nav = page.getByRole('navigation', { name: 'Settings' });
  await expect(nav).toBeVisible();
  return nav;
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme });
    });

    test('[web-122] a quiet button is drawn in the accent text and hovers on the raised accent tint @desktop', async ({
      page,
    }) => {
      await serve(page.context(), await controlsWorld());
      await openAt(page, '/');
      await openNewProjectFromScope(page);
      const dialog = page.getByRole('dialog', { name: 'New project' });
      await dialog.getByRole('button', { name: /icon/i }).click();
      const button = page.getByRole('button', { name: 'No icon' });
      await expect(button).toBeVisible();
      const label = button.locator('.mantine-Button-label');
      expect(await computed(label, 'color')).toBe(
        await tokenValue(page, 'color', 'var(--rumo-accent-text)'),
      );
      await button.hover();
      const hover = await tokenValue(page, 'backgroundColor', 'var(--rumo-accent-subtle-raised)');
      await expect.poll(() => computed(button, 'backgroundColor')).toBe(hover);
    });

    test('[web-123] a menu carries the float edge and the float shadow @desktop', async ({
      page,
    }) => {
      await start(page, new PhoneWorld());
      await page.getByRole('button', { name: 'Account', exact: true }).click();
      const menu = page.getByRole('menu');
      await expect(menu).toBeVisible();
      expect(await computed(menu, 'borderTopColor')).toBe(
        await tokenValue(page, 'borderTopColor', 'var(--rumo-border-float)'),
      );
      expect(await computed(menu, 'boxShadow')).toBe(
        await tokenValue(page, 'boxShadow', 'var(--rumo-shadow-float)'),
      );
    });

    test('[web-123] the New task dialog carries the float edge and the float shadow and dims the page @desktop', async ({
      page,
    }) => {
      await start(page, new PhoneWorld());
      await page.locator('header').getByRole('button', { name: 'New task' }).click();
      const dialog = page.getByRole('dialog', { name: 'New task' });
      await expect(dialog).toBeVisible();
      expect(await computed(dialog, 'boxShadow')).toBe(
        await tokenValue(
          page,
          'boxShadow',
          '0 0 0 1px var(--rumo-border-float), var(--rumo-shadow-float)',
        ),
      );
      expect(await computed(dialog, 'borderTopWidth')).toBe('0px');
      await expect(page.locator('.mantine-Modal-overlay')).toBeVisible();
    });

    test('[web-149] a control that cannot be used draws its label and icon in the disabled text colour at full opacity @desktop', async ({
      page,
    }) => {
      const world = await controlsWorld();
      await serve(page.context(), world);
      const expectDisabled = async (control: Locator): Promise<void> => {
        await expect(control).toBeVisible();
        const disabled = await tokenValue(page, 'color', 'var(--rumo-text-disabled)');
        expect(await computed(control, 'color')).toBe(disabled);
        expect(await computed(control, 'opacity')).toBe('1');
      };

      await openAt(page, '/tasks/full');
      await expectDisabled(page.getByRole('button', { name: 'Waits for…' }));

      await moveTo(page, '/tasks/busy');
      await expect(page.getByRole('heading', { name: 'Busy task' })).toBeVisible();
      let release: () => void = () => undefined;
      world.holdWrites = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.getByRole('combobox', { name: /^Model:/ }).click();
      await page.getByRole('option', { name: 'Opus' }).click();
      const model = page.getByRole('combobox', { name: /^Model:/ });
      await expectDisabled(model);
      expect(await computed(model.locator('svg.rumo-detail-pill-caret'), 'color')).toBe(
        await tokenValue(page, 'color', 'var(--rumo-text-disabled)'),
      );
      release();

      await moveTo(page, '/list');
      const row = page.getByRole('listitem', { name: /^Blocked proposal/ });
      await row.getByRole('button', { name: 'Start' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox', { name: 'Prompt' }).fill('');
      const startAnyway = dialog.getByRole('button', { name: 'Start anyway' });
      await expectDisabled(startAnyway);
      expect(await computed(startAnyway, 'borderTopColor')).toBe(
        await tokenValue(page, 'borderTopColor', 'var(--rumo-border-subtle)'),
      );
    });

    test('[web-151] a disabled danger menu item draws in the disabled text colour and a live one stays danger @desktop', async ({
      page,
    }) => {
      const world = await controlsWorld();
      await world.seed({ id: 'ask', title: 'Needs an answer', status: 'needs-me' });
      await serve(page.context(), world);
      await openAt(page, '/tasks/ask');
      const danger = await tokenValue(page, 'color', 'var(--rumo-danger)');
      const disabled = await tokenValue(page, 'color', 'var(--rumo-text-disabled)');
      await page.getByRole('button', { name: 'Task actions menu' }).click();
      const close = page.getByRole('menuitem', { name: 'Close' });
      await expect(close).toBeEnabled();
      expect(await computed(close, 'color')).toBe(danger);
      await page.keyboard.press('Escape');

      let release: () => void = () => undefined;
      world.holdWrites = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.getByRole('textbox', { name: 'Reply' }).fill('Go on');
      await page.getByRole('button', { name: 'Send & continue' }).click();
      await page.getByRole('button', { name: 'Task actions menu' }).click();
      await expect(close).toBeDisabled();
      expect(await computed(close, 'color')).toBe(disabled);
      expect(await computed(close, 'opacity')).toBe('1');
      release();
    });

    test('[web-150] the highlighted entry of a pill menu, Runs on and the task picker carries the focus bar @desktop', async ({
      page,
    }) => {
      await serve(page.context(), await controlsWorld());
      await openAt(page, '/tasks/plain');
      const bar = await tokenValue(page, 'boxShadow', 'inset 3px 0 0 var(--rumo-focus-ring)');
      const menus = [
        {
          opener: page.getByRole('combobox', { name: /^Model:/ }),
          option: '.rumo-detail-pill-option',
        },
        {
          opener: page.getByRole('combobox', { name: /^Runs on/ }),
          option: '.rumo-runs-on-option',
        },
        {
          opener: page.getByRole('button', { name: 'Waits for…' }),
          option: '.rumo-task-picker-option',
        },
      ];
      for (const { opener, option } of menus) {
        await opener.click();
        await expect(opener).toHaveAttribute('aria-expanded', 'true');
        await opener.press('ArrowDown');
        const highlighted = page.locator(`${option}[data-combobox-selected]`);
        await expect(highlighted).toHaveCount(1);
        expect(await computed(highlighted, 'boxShadow')).toBe(bar);
        await page.keyboard.press('Escape');
        await expect(opener).toHaveAttribute('aria-expanded', 'false');
      }
    });

    test('[web-117] the Machines count is muted text with a triangle, not a pill @desktop', async ({
      page,
    }) => {
      const world = new PhoneWorld();
      world.machines = [{ name: 'old-box', clientStatus: 'outdated' }];
      await start(page, world);
      const nav = await openSettings(page);
      await nav.getByRole('link', { name: /^Account\b/ }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible();
      const link = nav.getByRole('link', { name: /^Machines\b/ });
      const count = link.locator('span[aria-hidden="true"]').filter({ hasText: /^1$/ });
      await expect(count).toBeVisible();
      const muted = await tokenValue(page, 'color', 'var(--rumo-text-muted)');
      expect(await computed(count, 'color')).toBe(muted);
      expect(await computed(count.locator('svg'), 'color')).toBe(muted);
      expect(await computed(count, 'backgroundColor')).toBe(
        await tokenValue(page, 'backgroundColor', 'transparent'),
      );
    });
  });
}

test('[web-124] the Waiting column is outlined as Running is in dark @desktop', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const world = new PhoneWorld();
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  await world.seed({ id: 'task-wait', title: 'Wait for it', status: 'waiting' });
  await start(page, world);
  const column = page.getByRole('region', { name: /^Waiting\b/ });
  await expect(column).toBeVisible();
  const running = page.getByRole('region', { name: /^Running\b/ });
  expect(await computed(column, 'borderTopColor')).toBe(await computed(running, 'borderTopColor'));
});

async function expectTokenSizedIcons(page: Page, headerToken: string): Promise<void> {
  const svgErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('<svg>')) {
      svgErrors.push(message.text());
    }
  });
  await start(page, new PhoneWorld());
  const icon = page.locator('header').getByRole('button', { name: 'New task' }).locator('svg');
  await expect(icon).toBeVisible();
  const expected = await page.evaluate(
    (name) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)),
    headerToken,
  );
  expect(expected).toBeGreaterThan(0);
  const box = await icon.boundingBox();
  expect(box?.width).toBeCloseTo(expected, 1);
  expect(box?.height).toBeCloseTo(expected, 1);
  expect(svgErrors).toEqual([]);
}

test('[web-377] loading the board logs no <svg> attribute error and a header icon is as large as its token says', async ({
  page,
}) => {
  await expectTokenSizedIcons(page, '--rumo-icon-lg');
});

test('[web-377] loading the board logs no <svg> attribute error and a header icon is as large as its token says @desktop', async ({
  page,
}) => {
  await expectTokenSizedIcons(page, '--rumo-icon-md');
});

test('[web-076] Copy for a bug report ends one card padding before the full-width Versions table @desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await start(page, new PhoneWorld());
  const nav = await openSettings(page);
  await nav.getByRole('link', { name: /^Versions\b/ }).click();
  const button = page.getByRole('button', { name: 'Copy for a bug report' });
  const table = page.getByRole('table', { name: 'Versions' });
  await expect(button).toBeVisible();
  const right = async (locator: Locator): Promise<number> =>
    locator.evaluate((element) => element.getBoundingClientRect().right);
  const inset = (await right(table)) - (await right(button));
  expect(inset).toBeGreaterThanOrEqual(12);
  expect(inset).toBeLessThanOrEqual(17);
});

test('[web-117] the Settings index values line up in one column beside the side list @desktop', async ({
  page,
}) => {
  const world = new PhoneWorld();
  world.machines = [{ name: 'old-box', clientStatus: 'outdated' }];
  await start(page, world);
  await page.getByRole('banner').first().getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('navigation', { name: 'Settings' })).toBeVisible();
  const values = page
    .getByRole('navigation', { name: 'All pages' })
    .locator('.rumo-settings-row-value');
  await expect.poll(() => values.count()).toBeGreaterThan(2);
  const lefts = await values.evaluateAll((found) =>
    found.map((value) => value.getBoundingClientRect().left),
  );
  expect(new Set(lefts).size).toBe(1);
});

const exportOfEveryKind = async (world: PhoneWorld): Promise<string> => {
  const createdAt = '2026-01-01T00:00:00.000Z';
  const source = { kind: 'api', version: '1.0.0' };
  const header = {
    format: BOARD_EXPORT_FORMAT,
    version: BOARD_EXPORT_VERSION,
    createdAt,
    source,
  };
  const { slots } = await world.seedKeySetup();
  const user = {
    owner: 'owner',
    table: 'user',
    row: { createdAt, keyId: (await OWNER_KEYS).keyId, keySlots: slots, source: null },
  };
  const kinds = ['project', 'epic', 'machine', 'directory', 'task', 'task_dependency'] as const;
  return [header, user, ...kinds.map((kind) => accountRecord(kind))]
    .map((line) => JSON.stringify(line))
    .join('\n');
};

test('[web-581] at 375 the import table stays inside its card', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const world = new PhoneWorld();
  await serve(page.context(), world);
  await page.goto('/settings/account');
  await unlock(page);
  await expect(page.getByRole('button', { name: /^import/i })).toBeVisible();
  await page.getByLabel('Import file').setInputFiles({
    name: 'board.ndjson',
    mimeType: 'text/plain',
    buffer: Buffer.from(await exportOfEveryKind(world)),
  });

  const table = page.getByRole('table', { name: 'Import result' });
  await expect(table.getByRole('rowheader', { name: 'task dependencies' })).toBeVisible();
  const overflow = await table.evaluate((element) => {
    const container = element.parentElement!;
    const style = getComputedStyle(container);
    const inner = container.getBoundingClientRect().right - parseFloat(style.paddingRight);
    return element.getBoundingClientRect().right - inner;
  });
  expect(overflow).toBeLessThanOrEqual(0.5);
});

test('[web-067] a schedule row keeps its three actions on one line @desktop', async ({ page }) => {
  const world = new PhoneWorld();
  await world.seedSchedule({ id: 'nightly', title: 'Nightly audit' });
  await serve(page.context(), world);
  await page.goto('/automation');
  await unlock(page);

  const actions = page.getByRole('button', { name: /^(Delete|Edit|Pause) Nightly audit$/ });
  await expect(actions).toHaveCount(3);
  const tops = await actions.evaluateAll((buttons) =>
    buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
  );
  expect(new Set(tops).size).toBe(1);
});

test('[web-578] at 375 the usage windows of a machine line up', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const world = new PhoneWorld();
  world.onlineWithinSeconds = 270;
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  world.usageTexts.set(
    'laptop',
    JSON.stringify({
      held: 0,
      windows: {
        fiveHour: { percent: 62, resetsAt: inHours(3) },
        sevenDay: { percent: 91, resetsAt: inHours(72) },
      },
    }),
  );
  await serve(page.context(), world);
  await page.goto('/settings/machines/laptop');
  await unlock(page);

  const windows = page.getByRole('list', { name: 'Usage' }).getByRole('listitem');
  await expect(windows).toHaveCount(2);
  const lefts = await windows.evaluateAll((items) =>
    items.map((item) => {
      const text = document.createRange();
      text.selectNodeContents(item.lastChild!);
      return Math.round(text.getBoundingClientRect().left - item.getBoundingClientRect().left);
    }),
  );
  expect(lefts).toEqual([0, 0]);
});

test('[web-067] at 375 the machine list wraps a long name and the page stays in its width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const world = new PhoneWorld();
  world.machines = [
    { name: 'studio-linux-build-server-behind-the-office-printer', clientStatus: 'current' },
  ];
  await world.seedSchedule({ id: 'nightly', title: 'Nightly audit' });
  await serve(page.context(), world);
  await page.goto('/automation');
  await unlock(page);
  await page.getByRole('combobox', { name: 'Machine' }).click();

  const option = page.getByRole('option', { name: /studio-linux/ });
  await expect(option).toBeVisible();
  const box = await option.boundingBox();
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
});

test('[web-067] [web-123] on a phone Delete schedule and Reissue token fill the screen with their buttons at the bottom', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const world = new PhoneWorld();
  world.machines = [{ name: 'laptop', clientStatus: 'current' }];
  await world.seedSchedule({ id: 'nightly', title: 'Nightly audit' });
  await serve(page.context(), world);
  await page.goto('/automation');
  await unlock(page);

  const edges = async (button: string): Promise<readonly number[]> => {
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    const box = await dialog.boundingBox();
    const last = await dialog.getByRole('button', { name: button }).boundingBox();
    return [
      Math.round(box?.y ?? -1),
      Math.round((box?.y ?? 0) + (box?.height ?? 0)),
      Math.round((last?.y ?? 0) + (last?.height ?? 0)),
    ];
  };
  await page.getByRole('button', { name: 'Delete Nightly audit' }).click();
  await expect.poll(() => edges('Delete')).toEqual([0, 812, 800]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.goto('/settings/machines/laptop');
  await page.getByRole('button', { name: 'Reissue token' }).click();
  await expect.poll(() => edges('Reissue token')).toEqual([0, 812, 800]);
});

for (const width of [375, 768, 1280]) {
  test(`[web-067] at ${width} no field of Edit schedule takes focus behind the footer @desktop`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 700 });
    const world = new PhoneWorld();
    world.machines = [{ name: 'laptop', clientStatus: 'current' }];
    await world.seedSchedule({ id: 'nightly', title: 'Nightly audit' });
    await serve(page.context(), world);
    await page.goto('/automation');
    await unlock(page);
    await page.getByRole('button', { name: 'Edit Nightly audit' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit schedule' });
    await dialog
      .getByRole('textbox', { name: 'Prompt' })
      .fill(Array.from({ length: 40 }, (_, line) => `line ${line}`).join('\n'));
    const title = dialog.getByRole('textbox', { name: 'Title' });
    await title.focus();

    let reached = 0;
    let ended = false;
    while (!ended && reached < 30) {
      await page.keyboard.press('Tab');
      ended = await title.evaluate(
        (first) =>
          document.activeElement === first ||
          document.activeElement?.closest('.rumo-sheet-footer, .rumo-form-footer') !== null,
      );
      if (ended) break;
      reached += 1;
      // WebKit scrolls a focused field into view on a later rendering update.
      const covered = await page.evaluate(
        () =>
          new Promise<string>((judge) => {
            let last = '';
            let still = 0;
            const frame = () => {
              const focused = document.activeElement as HTMLElement;
              const footer = document.querySelector('.rumo-sheet-footer, .rumo-form-footer')!;
              const scrolled = document.querySelector('.rumo-auto-dialog')!.scrollTop;
              const box = focused.getBoundingClientRect();
              const top = footer.getBoundingClientRect().top;
              const now = `${box.top} ${box.bottom} ${top} ${scrolled}`;
              still = now === last ? still + 1 : 0;
              last = now;
              if (still < 5) {
                requestAnimationFrame(frame);
                return;
              }
              const fits = box.height < top / 2;
              const behind = fits ? (box.top + box.bottom) / 2 >= top : box.top >= top;
              const name = `${focused.tagName} ${focused.getAttribute('aria-label') ?? focused.textContent}`;
              const hidden = Math.round(Math.min(box.bottom - top, box.height));
              judge(
                behind
                  ? `${name}: ${hidden}px of its ${Math.round(box.height)}px are behind the footer`
                  : '',
              );
            };
            requestAnimationFrame(frame);
          }),
      );
      expect(covered).toBe('');
    }
    expect(ended).toBe(true);
    expect(reached).toBeGreaterThan(2);
  });
}
