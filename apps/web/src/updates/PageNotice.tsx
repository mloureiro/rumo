import { Button } from '@mantine/core';
import type { ReactNode } from 'react';

import { ArrowsClockwise } from '../components/icons.js';
import { Notice } from '../components/Notice.js';
import { useEnvironment } from '../session/index.js';

export const newPageText = (version: string): string => `Version ${version} of this page is ready.`;

export function PageNotice({ version }: { readonly version: string }): ReactNode {
  const environment = useEnvironment();
  return (
    <div className="rumo-connection-banners rumo-update-banner">
      <Notice
        tone="info"
        action={
          <Button
            size="compact-xs"
            variant="subtle"
            leftSection={
              <ArrowsClockwise size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
            }
            onClick={() => environment.reload()}
          >
            Reload
          </Button>
        }
      >
        <span className="rumo-connection-text">{newPageText(version)}</span>
      </Notice>
    </div>
  );
}
