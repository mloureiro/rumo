import { expect, type Locator, type Page } from '@playwright/test';

export const ACCOUNT_NAMES = {
  account: /^account$/i,
} as const;

export const accountButton = (page: Page): Locator =>
  page.getByRole('button', { name: ACCOUNT_NAMES.account });

export const accountTab = (page: Page): Locator =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: ACCOUNT_NAMES.account });

export async function chooseAccountItem(page: Page, name: RegExp): Promise<void> {
  await expect(accountButton(page).or(accountTab(page)).first()).toBeVisible();
  if (await accountButton(page).isVisible()) {
    await accountButton(page).click();
    await page.getByRole('menuitem', { name }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
  } else {
    await accountTab(page).click();
    await page.getByRole('main').getByRole('button', { name }).click();
  }
}

export const unlockedShell = (page: Page): Locator =>
  page.getByRole('button', { name: /^new task$/i }).first();
