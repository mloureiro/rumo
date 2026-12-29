import type { ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation, useSearchParams } from 'react-router';

import { CaretLeft } from '../../components/icons.js';
import { useLayoutTier } from '../../components/index.js';
import { useMachinePresence } from '../../components/machines/index.js';
import { useProjects } from '../../projects/index.js';
import { carryQuery } from '../automation/index.js';
import { SettingsNav } from './SettingsNav.js';
import './settings.css';
import { SETTINGS_BASE, SETTINGS_TAB_REDIRECTS, backAt } from './settings-sections.js';

export function SettingsLayout(): ReactNode {
  const tier = useLayoutTier();
  const { pathname, search } = useLocation();
  const [params] = useSearchParams();
  const compact = tier !== 'desktop';
  const machines = useMachinePresence().machines?.map((entry) => entry.machine.name);
  const projects = useProjects()?.projects;
  const back = compact ? backAt(pathname, machines, projects) : null;

  const tab = params.get('tab');
  const redirect = tab === null ? undefined : SETTINGS_TAB_REDIRECTS[tab];
  if (redirect !== undefined && pathname.replace(/\/$/, '') === SETTINGS_BASE) {
    return <Navigate to={carryQuery(redirect, search)} replace />;
  }

  return (
    <div className="rumo-settings" data-compact={compact ? '' : undefined}>
      {compact ? null : <SettingsNav />}
      <div className="rumo-settings-content">
        {back === null ? null : (
          <Link className="rumo-settings-back" to={back.to}>
            <CaretLeft size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            {back.label}
          </Link>
        )}
        <Outlet />
      </div>
    </div>
  );
}
