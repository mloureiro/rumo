import { expect, type Page } from '@playwright/test';

export const ACCOUNT_NAMES = {
  account: /^account$/i,
} as const;

export async function chooseAccountItem(page: Page, name: RegExp): Promise<void> {
  await page.getByRole('button', { name: ACCOUNT_NAMES.account }).click();
  await page.getByRole('menuitem', { name }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}
