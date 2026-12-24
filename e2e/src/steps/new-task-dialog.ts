import { expect, type Locator, type Page } from '@playwright/test';

export const NEW_TASK_FIELDS = {
  title: /^title( \(optional\))?$/i,
  moreOptions: /^more options$/i,
  runsOn: /^runs on:/i,
  anyMachine: /^any machine/i,
  autoDone: /^auto-?done$/i,
  lane: /^lane$/i,
  agent: /^agent$/i,
  labels: /^labels$/i,
} as const;

const UI_TIMEOUT_MS = 15_000;

export function newTaskDialog(page: Page): Locator {
  return page.getByRole('dialog', { name: /^new task$/i });
}

export async function openMoreOptions(page: Page): Promise<void> {
  const toggle = newTaskDialog(page).getByRole('button', { name: NEW_TASK_FIELDS.moreOptions });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

export async function pickRunsOn(page: Page, machine: string, directory: string): Promise<void> {
  const trigger = newTaskDialog(page).getByRole('combobox', { name: NEW_TASK_FIELDS.runsOn });
  await expect(trigger).toBeEnabled({ timeout: UI_TIMEOUT_MS });
  await trigger.click();
  await page.getByRole('group', { name: machine }).getByRole('option', { name: directory }).click();
  await expect(trigger).toHaveAccessibleName(`Runs on: ${machine} ${directory}`);
}

export async function pickPriority(page: Page, priority: string): Promise<void> {
  const trigger = newTaskDialog(page).getByRole('combobox', { name: /^priority:/i });
  await trigger.click();
  await page.getByRole('option', { name: priority, exact: true }).click();
  await expect(trigger).toHaveAccessibleName(`Priority: ${priority}`);
}

export async function pickAnyMachine(page: Page): Promise<void> {
  const trigger = newTaskDialog(page).getByRole('combobox', { name: NEW_TASK_FIELDS.runsOn });
  await expect(trigger).toBeEnabled({ timeout: UI_TIMEOUT_MS });
  await trigger.click();
  await page.getByRole('option', { name: NEW_TASK_FIELDS.anyMachine }).click();
  await expect(trigger).toHaveAccessibleName('Runs on: Any machine');
}

export async function setAutoDone(page: Page): Promise<void> {
  await openMoreOptions(page);
  await newTaskDialog(page).getByRole('switch', { name: NEW_TASK_FIELDS.autoDone }).check();
}
