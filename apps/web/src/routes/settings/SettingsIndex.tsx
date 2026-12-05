import type { ReactNode } from 'react';
import { Navigate } from 'react-router';

import { useCompactShell, usePageTitle } from '../../components/index.js';
import { SettingsNav } from './SettingsNav.js';

export function SettingsIndex(): ReactNode {
  const compact = useCompactShell();
  usePageTitle('Settings');
  if (!compact) return <Navigate to="machines" replace />;
  return <SettingsNav variant="index" />;
}
