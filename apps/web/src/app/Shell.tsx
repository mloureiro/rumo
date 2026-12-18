import { Box } from '@mantine/core';
import type { ReactNode } from 'react';
import { Outlet, useLocation } from 'react-router';

import { SignInPage } from '../auth/index.js';
import { KeyGate, useKeys } from '../keys/index.js';
import { PairingPanel } from '../pairing/index.js';
import {
  AppHeader,
  BOTTOM_BAR_HEIGHT,
  useBottomBar,
  useShellState,
  ConnectionBanners,
  DrilledHeaderProvider,
  ErrorBoundaryPanel,
  LeaveGuardProvider,
  NavCountsProvider,
  NewTaskProvider,
  PhoneNav,
  ServerStatePanel,
  NeedsMeNotifier,
  ThemeApplier,
  PageStart,
  Toasts,
  panelFor,
} from '../components/index.js';
import { EpicFilterGuard, EpicFilterProvider } from '../epics/index.js';
import { ProjectFilterGuard, ProjectFilterProvider } from '../projects/index.js';
import { useServers } from '../servers/index.js';
import { useEnvironment } from '../session/index.js';

function Content(): ReactNode {
  const { active, connectionOf, hasAnswered, viewed } = useServers();
  const environment = useEnvironment();
  const location = useLocation();
  const view = active === null ? null : connectionOf(active.id);
  if (viewed.length > 1 && (location.pathname === '/' || location.pathname === '/backlog')) {
    return (
      <ErrorBoundaryPanel onReload={environment.reload} resetKey={location.pathname}>
        <Outlet />
      </ErrorBoundaryPanel>
    );
  }
  if (active !== null && view?.state === 'signed-out') {
    return <SignInPage server={active} signedOut={hasAnswered(active.id)} />;
  }
  if (active !== null && view?.state === 'needs-pairing') return <PairingPanel server={active} />;
  const panel = view === null ? null : panelFor(view);
  if (panel !== null) return <ServerStatePanel content={panel} />;
  return (
    <ErrorBoundaryPanel onReload={environment.reload} resetKey={location.pathname}>
      <KeyGate>
        <Outlet />
      </KeyGate>
    </ErrorBoundaryPanel>
  );
}

export function Shell(): ReactNode {
  const { epoch } = useKeys();
  const { canCompose } = useShellState();
  const bottomBar = useBottomBar();
  return (
    <ProjectFilterProvider>
      <EpicFilterProvider>
        <NewTaskProvider key={epoch} enabled={canCompose}>
          <NavCountsProvider>
            <LeaveGuardProvider>
              <DrilledHeaderProvider>
                <PageStart />
                <ProjectFilterGuard />
                <EpicFilterGuard />
                <AppHeader />
                <ConnectionBanners />
                <Box
                  component="main"
                  style={{
                    minWidth: 0,
                    padding: 'var(--mantine-spacing-md)',
                    paddingBottom: bottomBar
                      ? `calc(${BOTTOM_BAR_HEIGHT} + var(--mantine-spacing-md) + env(safe-area-inset-bottom))`
                      : 'var(--mantine-spacing-md)',
                  }}
                >
                  <Content />
                </Box>
                <PhoneNav />
                <NeedsMeNotifier />
                <ThemeApplier />
                <Toasts
                  {...(bottomBar
                    ? {
                        bottom: `calc(${BOTTOM_BAR_HEIGHT} + var(--mantine-spacing-md) + env(safe-area-inset-bottom))`,
                      }
                    : {})}
                />
              </DrilledHeaderProvider>
            </LeaveGuardProvider>
          </NavCountsProvider>
        </NewTaskProvider>
      </EpicFilterProvider>
    </ProjectFilterProvider>
  );
}
