import { Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';

import { useServers, type ConnectionView } from '../servers/index.js';
import { GateCard } from './GateCard.js';
import { usePageTitle } from './page-title.js';

interface PanelContent {
  readonly title: string;
  readonly text: string;
}

export const panelFor = (view: ConnectionView): PanelContent | null => {
  switch (view.state) {
    case 'too-old':
      return { title: 'Client too old', text: view.message };
    case 'too-new':
      return { title: 'Server too old', text: view.message };
    default:
      return null;
  }
};

export function ServerStatePanel({ content }: { readonly content: PanelContent }): ReactNode {
  const { active } = useServers();
  usePageTitle(content.title);
  return (
    <GateCard server={active}>
      <Stack role="region" aria-label={content.title} gap="sm">
        <Title order={1}>{content.title}</Title>
        <Text>{content.text}</Text>
      </Stack>
    </GateCard>
  );
}
