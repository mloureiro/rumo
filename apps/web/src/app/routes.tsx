import { createRoutesFromElements, Navigate, Route, useLocation } from 'react-router';
import type { ReactNode } from 'react';

import { ApprovePage, OIDC_RETURN_PATH, ReturnPage, SAML_RETURN_PATH } from '../auth/index.js';
import {
  AutomationPage,
  BoardPage,
  FEEDS_HREF,
  ListPage,
  MorePage,
  NotFoundPage,
  SETTINGS_SECTIONS,
  SettingsIndex,
  SettingsLayout,
  MachineDetailPage,
  ProjectDetailPage,
  SettingsPanelRoute,
  SetupPage,
  TaskLink,
  TaskPage,
  carryQuery,
} from '../routes/index.js';
import { formatFilter, STATUS_PARAM, type ListKey } from '../routes/list/list-filter.js';
import { AuthLayout } from './AuthLayout.js';
import { Shell } from './Shell.js';

function SchedulesRedirect(): ReactNode {
  const { search } = useLocation();
  return <Navigate to={`/automation${search}`} replace />;
}

function FeedsRedirect(): ReactNode {
  const { search } = useLocation();
  return <Navigate to={carryQuery(FEEDS_HREF, search)} replace />;
}

function ListRedirect(props: { readonly status: readonly ListKey[] }): ReactNode {
  const query = new URLSearchParams(useLocation().search);
  const status = formatFilter(props.status);
  if (status !== null) query.set(STATUS_PARAM, status);
  return <Navigate to={{ pathname: '/list', search: query.toString() }} replace />;
}

export const appRoutes = createRoutesFromElements(
  <>
    <Route element={<AuthLayout />}>
      <Route path="approve" element={<ApprovePage />} />
      <Route path={OIDC_RETURN_PATH.slice(1)} element={<ReturnPage kind="oidc" />} />
      <Route path={SAML_RETURN_PATH.slice(1)} element={<ReturnPage kind="saml" />} />
    </Route>
    <Route path="backlog" element={<ListRedirect status={['proposals', 'backlog']} />} />
    <Route path="closed" element={<ListRedirect status={['closed']} />} />
    <Route element={<Shell />}>
      <Route index element={<BoardPage />} />
      <Route path="list" element={<ListPage />} />
      <Route path="automation" element={<AutomationPage />} />
      <Route path="schedules" element={<SchedulesRedirect />} />
      <Route path="settings" element={<SettingsLayout />}>
        <Route index element={<SettingsIndex />} />
        {SETTINGS_SECTIONS.map((section) => (
          <Route
            key={section.path}
            path={section.path}
            element={<SettingsPanelRoute section={section} />}
          />
        ))}
        <Route path="machines/:name" element={<MachineDetailPage />} />
        <Route path="projects/:id" element={<ProjectDetailPage />} />
        <Route path="feeds" element={<FeedsRedirect />} />
        <Route path="versions" element={<Navigate to="/settings/updates" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="more" element={<MorePage />} />
      <Route path="setup" element={<SetupPage />} />
      <Route path="tasks/:id" element={<TaskPage />} />
      <Route path="t/:id" element={<TaskLink />} />
      <Route path="*" element={<NotFoundPage />} />
    </Route>
  </>,
);
