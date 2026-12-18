import { useEffect, type ReactNode } from 'react';

import { useSettings } from '../pages/index.js';
import { applyTheme, syncTheme, usePendingTheme } from '../theme/index.js';

export function ThemeApplier(): ReactNode {
  const settings = useSettings()?.settings;
  const pending = usePendingTheme();
  useEffect(() => {
    if (pending === null) syncTheme(settings);
    else applyTheme(pending);
  }, [settings, pending]);
  return null;
}
