import { Button, Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';

import { useServers, type ConnectionView } from '../servers/index.js';
import { GateCard } from './GateCard.js';
import { GateActions } from './gate-parts.js';
import { Copy } from './icons.js';
import { Notice } from './Notice.js';
import { usePageTitle } from './page-title.js';
import { useCopy } from './use-copy.js';
import { versionReport } from './version-report.js';

interface PanelContent {
  readonly title: string;
  readonly text: string;
  readonly next: string;
  readonly report: string;
}

export const panelFor = (view: ConnectionView): PanelContent | null => {
  switch (view.state) {
    case 'too-old':
      return {
        title: 'Client too old',
        text: view.message,
        next: 'Update this app, then open the server again.',
        report: versionReport(view.server),
      };
    case 'too-new':
      return {
        title: 'Server too old',
        text: view.message,
        next: 'Update Rumo Server on that computer, then open it again.',
        report: versionReport(view.server),
      };
    default:
      return null;
  }
};

export function ServerStatePanel({ content }: { readonly content: PanelContent }): ReactNode {
  const { active } = useServers();
  const { state, copy } = useCopy(content.report);
  usePageTitle(content.title);
  return (
    <GateCard server={active}>
      <Stack role="region" aria-label={content.title} gap="sm">
        <Title order={1}>{content.title}</Title>
        <p className="rumo-gate-says">{content.text}</p>
        <Text>{content.next}</Text>
        {state === 'copied' ? (
          <Notice tone="ok">Copied. Paste it into the bug report.</Notice>
        ) : null}
        {state === 'refused' ? (
          <Notice tone="danger">The browser did not allow copying.</Notice>
        ) : null}
        <GateActions>
          <Button
            leftSection={<Copy size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            onClick={copy}
          >
            Copy for a bug report
          </Button>
        </GateActions>
      </Stack>
    </GateCard>
  );
}
