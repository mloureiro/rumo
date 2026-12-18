import { useEffect, type ReactNode } from 'react';

import { useSettings } from '../pages/index.js';
import { syncTheme } from '../theme/index.js';

export function ThemeApplier(): ReactNode {
  const settings = useSettings()?.settings;
  useEffect(() => syncTheme(settings), [settings]);
  return null;
}
