import { listClientMachinesRoute } from '@rumo/contract';
import { expect, test } from '@playwright/test';

import { PROJECT_HOME_ID } from '../test/projects-world.js';
import { PhoneWorld, serve, unlock } from './world.js';

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`[web-545] a list still loading shows its shape after one second and no count, with motion ${reducedMotion}`, async ({
    page,
  }) => {
    const world = new PhoneWorld();
    await world.seedProjects([{ id: PROJECT_HOME_ID, name: null, icon: null, isDefault: true }]);
    await page.emulateMedia({ reducedMotion });
    await serve(page.context(), world);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(`**${listClientMachinesRoute.path}*`, async (route) => {
      await held;
      await route.fallback();
    });
    await page.goto('/settings/machines');
    await unlock(page);

    const loading = page.getByRole('main').getByText('Loading…');
    await expect(loading).toBeAttached();

    const seek = (time: number): Promise<number> =>
      page.evaluate((at) => {
        const appearing = document
          .getAnimations()
          .filter(
            (animation) =>
              animation instanceof CSSAnimation &&
              animation.animationName === 'rumo-loading-appear',
          );
        for (const animation of appearing) {
          animation.pause();
          animation.currentTime = at;
        }
        return appearing.length;
      }, time);

    expect(await seek(999)).toBe(1);
    await expect(loading).toBeHidden();
    expect(await seek(1000)).toBe(1);
    await expect(loading).toBeVisible();
    await expect(page.locator('.rumo-settings-page')).not.toContainText(/\d/);
    release();
  });
}
