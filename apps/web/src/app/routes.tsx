import { createRoutesFromElements, Navigate, Route, useLocation } from 'react-router';
import type { ReactNode } from 'react';

import { ApprovePage, OIDC_RETURN_PATH, ReturnPage, SAML_RETURN_PATH } from '../auth/index.js';
import {
  AutomationPage,
  BacklogPage,
  BoardPage,
  ClosedPage,
  ListPage,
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
} from '../routes/index.js';
import { AuthLayout } from './AuthLayout.js';
import { Shell } from './Shell.js';

function SchedulesRedirect(): ReactNode {
  const { search } = useLocation();
  return <Navigate to={`/automation${search}`} replace />;
}

export const appRoutes = createRoutesFromElements(
  <>
    <Route element={<AuthLayout />}>
      <Route path="approve" element={<ApprovePage />} />
      <Route path={OIDC_RETURN_PATH.slice(1)} element={<ReturnPage kind="oidc" />} />
      <Route path={SAML_RETURN_PATH.slice(1)} element={<ReturnPage kind="saml" />} />
    </Route>
    <Route element={<Shell />}>
      <Route index element={<BoardPage />} />
      <Route path="list" element={<ListPage />} />
      <Route path="backlog" element={<BacklogPage />} />
      <Route path="automation" element={<AutomationPage />} />
      <Route path="schedules" element={<SchedulesRedirect />} />
      <Route path="closed" element={<ClosedPage />} />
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
        <Route path="feeds" element={<Navigate to="/automation" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
      <Route path="setup" element={<SetupPage />} />
      <Route path="tasks/:id" element={<TaskPage />} />
      <Route path="t/:id" element={<TaskLink />} />
      <Route path="*" element={<NotFoundPage />} />
    </Route>
  </>,
);
