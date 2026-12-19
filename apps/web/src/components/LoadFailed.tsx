import { Button } from '@mantine/core';
import type { ReactNode } from 'react';

import { ArrowsClockwise } from './icons.js';
import { Notice } from './Notice.js';

const ICON = 'var(--rumo-icon-md)';

export function RetryButton(props: { readonly onClick: () => void }): ReactNode {
  return (
    <Button
      variant="default"
      size="compact-sm"
      leftSection={<ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />}
      onClick={props.onClick}
    >
      Try again
    </Button>
  );
}

export function LoadFailed(props: {
  readonly children: ReactNode;
  readonly onRetry: () => void;
}): ReactNode {
  return (
    <Notice tone="danger" action={<RetryButton onClick={props.onRetry} />}>
      {props.children}
    </Notice>
  );
}
