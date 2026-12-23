import { Button, Stack, Text, TextInput, Title } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { GateCard } from '../components/GateCard.js';
import { Trash } from '../components/icons.js';
import { Notice } from '../components/Notice.js';
import { usePageTitle } from '../components/page-title.js';
import { useServers } from '../servers/index.js';
import { useKeys } from './KeysProvider.js';
import type { KeysState } from './inspect.js';

export const FORGET_WORD = 'FORGET';

export function ForgetScreen(props: {
  readonly state: Extract<KeysState, { status: 'forget' }>;
}): ReactNode {
  const { forget } = useKeys();
  const { active } = useServers();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  usePageTitle('Key changed');
  const { stored, owner } = props.state;
  const differsBy = stored.owner === owner ? 'a different key' : 'a different account';
  return (
    <GateCard server={active}>
      <Stack role="region" aria-label="Stored key does not match" gap="sm">
        <Title order={1}>This device holds {differsBy}</Title>
        <Notice tone="warn">
          The key saved on this device does not belong to the account this server now answers with.
          Nothing can be read until the saved key is forgotten.
        </Notice>
        <Text>Type {FORGET_WORD} to remove the saved key from this device and continue.</Text>
        <TextInput
          label="Type FORGET to confirm"
          value={typed}
          onChange={(event) => setTyped(event.currentTarget.value)}
          autoComplete="off"
        />
        <Button
          variant="subtle"
          color="var(--rumo-danger)"
          disabled={typed !== FORGET_WORD}
          loading={busy}
          leftSection={<Trash size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          onClick={() => {
            setBusy(true);
            void forget().finally(() => setBusy(false));
          }}
        >
          Forget key
        </Button>
      </Stack>
    </GateCard>
  );
}
