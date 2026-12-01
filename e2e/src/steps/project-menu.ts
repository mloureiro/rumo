import { expect, type Locator, type Page } from '@playwright/test';

export const PROJECT_MENU = {
  pill: /^project: /i,
  allProjects: /^all projects( \d+ open tasks?)?$/i,
  newProject: /^new project…$/i,
} as const;

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const projectItemName = (name: string | RegExp): RegExp =>
  typeof name === 'string' ? new RegExp(`^${escaped(name)}( \\d+ open tasks?)?$`) : name;

export const projectPill = (page: Page): Locator =>
  page.getByRole('button', { name: PROJECT_MENU.pill });

export async function openProjectMenu(page: Page): Promise<Locator> {
  await projectPill(page).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

export async function chooseProject(page: Page, name: string | RegExp): Promise<void> {
  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: projectItemName(name) }).click();
  await expect(menu).toBeHidden();
}

export async function chooseProjectAction(
  page: Page,
  project: string,
  action: RegExp,
): Promise<void> {
  const menu = await openProjectMenu(page);
  await menu
    .getByRole('menuitem', { name: new RegExp(`^project actions for ${escaped(project)}$`, 'i') })
    .click();
  await menu.getByRole('menuitem', { name: action }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}

export async function closeProjectMenu(page: Page): Promise<void> {
  await projectPill(page).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}
