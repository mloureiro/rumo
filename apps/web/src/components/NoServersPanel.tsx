import { Button, Group, Stack, Text, Title } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { ReactNode } from 'react';

import { AddServerDialog } from '../servers-dialog/index.js';
import { useServers } from '../servers/index.js';
import { GateCard } from './GateCard.js';
import { Plus } from './icons.js';
import { focusPageStart } from './page-start.js';
import { usePageTitle } from './page-title.js';

const TITLE = 'No servers yet';
const NONE_OPEN = 'No servers are open';

export function NoServersPanel(): ReactNode {
  const [adding, dialog] = useDisclosure(false);
  // The client app's All servers window lists only the servers that have an open window.
  const clientApp = useServers().transportContext.bridge?.kind === 'client-app';
  const title = clientApp ? NONE_OPEN : TITLE;
  usePageTitle(title);
  if (clientApp) {
    return (
      <GateCard server={null} withoutServersControl>
        <Stack role="region" aria-label={title} gap="sm">
          <Title order={1}>{title}</Title>
          <Text>Open a server from the Servers window. Its tasks then show here.</Text>
        </Stack>
      </GateCard>
    );
  }
  return (
    <GateCard server={null} withoutServersControl>
      <Stack role="region" aria-label={TITLE} gap="sm">
        <Title order={1}>{TITLE}</Title>
        <Text>Add one to get started.</Text>
        <Group justify="flex-end">
          <Button
            leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            onClick={dialog.open}
          >
            Add server
          </Button>
        </Group>
      </Stack>
      <AddServerDialog opened={adding} onClose={dialog.close} onAdded={focusPageStart} />
    </GateCard>
  );
}
