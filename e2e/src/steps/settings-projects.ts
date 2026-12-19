import { expect, type Locator, type Page } from '@playwright/test';

import { openSettings } from './scenario.js';

const PROJECTS_LINK = /^projects$/i;

export const SETTINGS_PROJECTS = {
  newProject: /^new project$/i,
  nameField: /^name$/i,
  addIcon: /^add a project icon$/i,
  create: /^create project$/i,
  saveName: /^save name$/i,
  deleteProject: /^delete project$/i,
  moveTasks: /move.*default/i,
  deleteTasks: /delete.*with the project/i,
} as const;

export async function openSettingsProjects(page: Page): Promise<void> {
  await openSettings(page, PROJECTS_LINK);
  await expect(page).toHaveURL(/\/settings\/projects$/);
}

export const projectAction = (
  page: Page,
  verb: 'Rename' | 'Archive' | 'Unarchive' | 'Delete',
  project: string,
): Locator => page.getByRole('button', { name: `${verb} ${project}`, exact: true });

export async function createProjectOnPage(page: Page, name: string, glyph?: string): Promise<void> {
  await page.getByRole('button', { name: SETTINGS_PROJECTS.newProject }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel(SETTINGS_PROJECTS.nameField).fill(name);
  if (glyph !== undefined) {
    await dialog.getByRole('button', { name: SETTINGS_PROJECTS.addIcon }).click();
    await dialog.getByText('Icons', { exact: true }).click();
    await dialog.getByRole('button', { name: glyph, exact: true }).click();
  }
  await dialog.getByRole('button', { name: SETTINGS_PROJECTS.create }).click();
  await expect(dialog).toBeHidden();
}

export async function renameProjectOnPage(
  page: Page,
  project: string,
  name: string,
): Promise<void> {
  await projectAction(page, 'Rename', project).click();
  const field = page.getByRole('textbox', { name: SETTINGS_PROJECTS.nameField });
  await field.fill(name);
  await field.press('Enter');
  await expect(field).toBeHidden();
}

export async function changeProjectIconOnPage(
  page: Page,
  project: string,
  iconLabel: string,
): Promise<void> {
  const escaped = project.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await page
    .getByRole('button', { name: new RegExp(`^(Add an icon to|Change icon for) ${escaped}$`) })
    .click();
  await page.getByRole('button', { name: iconLabel, exact: true }).click();
}

export async function deleteProjectOnPage(
  page: Page,
  project: string,
  then?: 'move' | 'delete',
): Promise<void> {
  await projectAction(page, 'Delete', project).click();
  const dialog = page.getByRole('dialog', { name: `Delete ${project}?` });
  await expect(dialog).toBeVisible();
  if (then !== undefined) {
    const choice = then === 'move' ? SETTINGS_PROJECTS.moveTasks : SETTINGS_PROJECTS.deleteTasks;
    await dialog.getByRole('radio', { name: choice }).check();
  }
  await dialog.getByRole('button', { name: SETTINGS_PROJECTS.deleteProject }).click();
  await expect(dialog).toBeHidden();
}
