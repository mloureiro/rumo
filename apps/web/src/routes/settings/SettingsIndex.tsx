import type { ReactNode } from 'react';

import { usePageTitle } from '../../components/index.js';
import { SettingsNav } from './SettingsNav.js';

export function SettingsIndex(): ReactNode {
  usePageTitle('Settings');
  return <SettingsNav variant="index" />;
}
