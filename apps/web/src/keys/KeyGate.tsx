import { Button, Loader, Stack } from '@mantine/core';
import type { ReactNode } from 'react';

import { GateCard } from '../components/GateCard.js';
import { GateActions } from '../components/gate-parts.js';
import { ArrowsClockwise } from '../components/icons.js';
import { Notice } from '../components/Notice.js';
import { useServers } from '../servers/index.js';
import { ForgetScreen } from './ForgetScreen.js';
import { useKeys } from './KeysProvider.js';
import { SetupScreen } from './SetupScreen.js';
import { UnlockScreen } from './UnlockScreen.js';

function Checking(): ReactNode {
  return <Loader role="status" aria-label="Checking the encryption key" m="xl" />;
}

export function KeyGate({ children }: { readonly children: ReactNode }): ReactNode {
  const { active, connectionOf } = useServers();
  const { state, reinspect } = useKeys();
  if (active === null) return children;
  const connection = connectionOf(active.id).state;
  if (connection !== 'up') return children;
  switch (state.status) {
    case 'unlocked':
      return children;
    case 'setup':
      return <SetupScreen owner={state.owner} />;
    case 'locked':
      return <UnlockScreen owner={state.owner} />;
    case 'forget':
      return <ForgetScreen state={state} />;
    case 'failed':
      return (
        <GateCard server={active} mark="locked">
          <Stack gap="sm">
            <Notice tone="danger">{state.message}</Notice>
            <GateActions>
              <Button
                leftSection={
                  <ArrowsClockwise size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                }
                onClick={reinspect}
              >
                Try again
              </Button>
            </GateActions>
          </Stack>
        </GateCard>
      );
    case 'idle':
      return <Checking />;
  }
}
