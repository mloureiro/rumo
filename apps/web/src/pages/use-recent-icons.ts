import { parseIcon } from '@rumo/contract';

import { phosphorGlyph } from '../components/phosphor-catalogue.js';
import { failureSentence } from '../components/request-failure.js';
import { useToasts } from '../components/toasts.js';
import {
  RECENT_ICONS_LIMIT,
  RECENT_ICONS_SETTING,
  settingAt,
  useSettings,
} from './use-settings.js';

export interface RecentIcons {
  readonly icons: readonly string[];
  record(icon: string): void;
}

export const pushRecent = (icons: readonly string[], icon: string): readonly string[] =>
  [icon, ...icons.filter((entry) => entry !== icon)].slice(0, RECENT_ICONS_LIMIT);

const shippedIcon = (icon: string): boolean => {
  const parsed = parseIcon(icon);
  return parsed.kind !== 'phosphor' || phosphorGlyph(parsed.name) !== undefined;
};

export function useRecentIcons(): RecentIcons {
  const data = useSettings({ inlineError: true });
  const toasts = useToasts();
  const stored = data?.settings === undefined ? [] : settingAt(data.settings, RECENT_ICONS_SETTING);
  const icons = Array.isArray(stored)
    ? stored.filter(
        (entry): entry is string => typeof entry === 'string' && entry !== '' && shippedIcon(entry),
      )
    : [];
  return {
    icons,
    record: (icon) => {
      if (data === null || !data.offered || data.settings === undefined || icon === '') return;
      void data.set(RECENT_ICONS_SETTING, pushRecent(icons, icon)).catch((cause: unknown) => {
        toasts.push(
          failureSentence('The icon could not be added to your recent icons.', cause),
          'lasting',
        );
      });
    },
  };
}
