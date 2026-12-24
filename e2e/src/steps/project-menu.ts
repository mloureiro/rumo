import { expect, type Locator, type Page } from '@playwright/test';

export const PROJECT_MENU = {
  pill: /^scope: /i,
  menu: /^scope$/i,
  projects: /^project$/i,
  allProjects: /^all projects(,|$)/i,
  newProject: /^new project…$/i,
} as const;

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const projectItemName = (name: string | RegExp): RegExp =>
  typeof name === 'string' ? new RegExp(`^${escaped(name)}(,|$)`) : name;

export const projectPill = (page: Page): Locator =>
  page.getByRole('button', { name: PROJECT_MENU.pill });

export const scopeMenu = (page: Page): Locator =>
  page.getByRole('dialog', { name: PROJECT_MENU.menu });

export async function openScopeMenu(page: Page): Promise<Locator> {
  await projectPill(page).click();
  const menu = scopeMenu(page);
  await expect(menu).toBeVisible();
  return menu;
}

export async function closeScopeMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(scopeMenu(page)).toHaveCount(0);
}

export async function openProjectMenu(page: Page): Promise<Locator> {
  return (await openScopeMenu(page)).getByRole('region', { name: PROJECT_MENU.projects });
}

export async function chooseProject(page: Page, name: string | RegExp): Promise<void> {
  const projects = await openProjectMenu(page);
  await projects.getByRole('button', { name: projectItemName(name) }).click();
  await closeScopeMenu(page);
}

export async function openEpicColumn(page: Page): Promise<Locator> {
  return (await openScopeMenu(page)).getByRole('region', { name: /^epic/i });
}

export async function chooseEpic(page: Page, name: string | RegExp): Promise<void> {
  const epics = await openEpicColumn(page);
  await epics.getByRole('button', { name: projectItemName(name) }).click();
  await expect(scopeMenu(page)).toHaveCount(0);
}

export async function chooseServer(page: Page, name: string | RegExp): Promise<void> {
  const menu = await openScopeMenu(page);
  await menu
    .getByRole('region', { name: /^server$/i })
    .getByRole('button', { name: projectItemName(name) })
    .click();
  await closeScopeMenu(page);
}
