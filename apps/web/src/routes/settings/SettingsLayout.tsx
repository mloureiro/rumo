import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router';

import { useLayoutTier, useSetDrilledHeader } from '../../components/index.js';
import { SettingsNav } from './SettingsNav.js';
import './settings.css';
import { SETTINGS_BASE, SETTINGS_TAB_REDIRECTS, sectionAt } from './settings-sections.js';

export function SettingsLayout(): ReactNode {
  const tier = useLayoutTier();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const compact = tier !== 'desktop';
  const section = sectionAt(pathname);
  useSetDrilledHeader(
    compact && section !== null
      ? { back: { to: SETTINGS_BASE, label: 'Settings' }, title: section.label }
      : null,
  );

  const tab = params.get('tab');
  const redirect = tab === null ? undefined : SETTINGS_TAB_REDIRECTS[tab];
  if (redirect !== undefined && pathname.replace(/\/$/, '') === SETTINGS_BASE) {
    return <Navigate to={redirect} replace />;
  }

  return (
    <div className="rumo-settings" data-compact={compact ? '' : undefined}>
      {compact ? null : <SettingsNav />}
      <div className="rumo-settings-content">
        <Outlet />
      </div>
    </div>
  );
}
