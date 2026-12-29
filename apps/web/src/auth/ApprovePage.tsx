import { authHandoffApproveRoute, authHandoffDescribeRoute } from '@rumo/contract';
import { Button, Code, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';

import { GateCard } from '../components/GateCard.js';
import { GateActions } from '../components/gate-parts.js';
import { Check } from '../components/icons.js';
import { Notice } from '../components/Notice.js';
import { ServerStatePanel, panelFor } from '../components/ServerStatePanel.js';
import { usePageTitle } from '../components/page-title.js';
import { failureSentence, type OwnReasons } from '../components/request-failure.js';
import { SilentReason } from '../components/SilentReason.js';
import { useSilentReason } from '../components/use-silent-reason.js';
import { useServers } from '../servers/index.js';
import { callRoute } from './api.js';
import { SignInPage } from './SignInPage.js';

const NOT_LOADED = 'The sign-in request could not be loaded.';
const NOT_APPROVED = 'The sign-in was not approved.';
const CODE_REASONS: OwnReasons = {
  missing: 'The code is unknown or has expired.',
  forbidden: 'The code was already approved.',
};

export function ApprovePage(): ReactNode {
  const { active, connectionOf, clientOf } = useServers();
  const [params] = useSearchParams();
  const code = params.get('code');
  const flow = params.get('flow') ?? code;
  const [approved, setApproved] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const silent = useSilentReason('Approve');
  const silentId = useId();
  usePageTitle('Approve sign-in');

  const view = active === null ? null : connectionOf(active.id);
  const client = active === null ? null : clientOf(active.id);
  const signedIn = view?.state === 'up';

  const described = useQuery({
    queryKey: ['handoff-describe', active?.id, flow],
    queryFn: ({ signal }) =>
      callRoute(
        client as NonNullable<typeof client>,
        authHandoffDescribeRoute,
        { flow: flow as string },
        { signal },
      ),
    enabled: signedIn && client !== null && flow !== null && params.get('flow') !== null,
  });
  const shownCode = params.get('flow') === null ? code : (described.data?.code ?? null);

  if (active === null || view === null || view.state === 'checking') {
    return (
      <GateCard server={active}>
        <Text>Checking the server.</Text>
      </GateCard>
    );
  }
  const panel = panelFor(view);
  if (panel !== null) return <ServerStatePanel content={panel} />;

  if (code === null || flow === null) {
    return (
      <GateCard server={active}>
        <Stack gap="sm">
          <Title order={1}>Approve sign-in</Title>
          <Notice tone="danger">This link has no code. Start the sign-in again.</Notice>
        </Stack>
      </GateCard>
    );
  }

  if (view.state === 'signed-out') {
    return (
      <SignInPage
        server={active}
        allowHandoff={false}
        intro={
          <Text>
            Sign in here to approve the code <Code>{code}</Code> for another browser.
          </Text>
        }
      />
    );
  }

  const approve = async (): Promise<void> => {
    if (client === null) return;
    setFailure(null);
    try {
      await callRoute(client, authHandoffApproveRoute, { flow });
      setApproved(true);
    } catch (cause) {
      setFailure(failureSentence(NOT_APPROVED, cause, CODE_REASONS));
    }
  };

  return (
    <GateCard server={active}>
      <Stack gap="sm" role="region" aria-label="Approve sign-in">
        <Title order={1}>Approve sign-in</Title>
        {approved ? (
          <Text role="status">Approved. The other browser is now signed in.</Text>
        ) : (
          <>
            <Text>
              Another browser asks to sign in to {active.name}. Approve only if it shows this code.
            </Text>
            {shownCode === null ? null : <Code className="rumo-gate-code">{shownCode}</Code>}
            {described.isError ? (
              <Notice tone="danger">
                {failureSentence(NOT_LOADED, described.error, CODE_REASONS)}
              </Notice>
            ) : null}
            {failure === null ? null : <Notice tone="danger">{failure}</Notice>}
            <SilentReason id={silentId} reason={silent} />
            <GateActions>
              <Button
                disabled={shownCode === null || silent !== null}
                aria-describedby={silent === null ? undefined : silentId}
                leftSection={<Check size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
                onClick={() => void approve()}
              >
                Approve
              </Button>
            </GateActions>
          </>
        )}
      </Stack>
    </GateCard>
  );
}
