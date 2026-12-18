import { settingAt, type SettingsValue } from '../pages/use-settings.js';
import { deviceStore } from '../storage/index.js';
import { DEFAULT_THEME, THEMES } from './tokens.js';

export const THEME_SETTING = 'appearance.theme';
export const THEME_MIRROR_KEY = 'theme';
export const THEME_ATTRIBUTE = 'data-rumo-theme';

export type ThemeId = (typeof THEMES)[number]['id'];

const isThemeId = (value: unknown): value is ThemeId =>
  THEMES.some((choice) => choice.id === value);

export const resolveTheme = (value: unknown): ThemeId =>
  isThemeId(value) ? value : (DEFAULT_THEME as ThemeId);

export const readMirror = (): ThemeId => resolveTheme(deviceStore().get(THEME_MIRROR_KEY));

export const writeMirror = (id: ThemeId): void => deviceStore().set(THEME_MIRROR_KEY, id);

export const applyTheme = (id: ThemeId): void => {
  const root = document.documentElement;
  if (id === DEFAULT_THEME) root.removeAttribute(THEME_ATTRIBUTE);
  else root.setAttribute(THEME_ATTRIBUTE, id);
};

export const paintFromMirror = (): void => applyTheme(readMirror());

export const syncTheme = (settings: SettingsValue | undefined): void => {
  if (settings === undefined) return;
  const id = resolveTheme(settingAt(settings, THEME_SETTING));
  applyTheme(id);
  writeMirror(id);
};
