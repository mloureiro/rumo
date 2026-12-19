import { Button } from '@mantine/core';
import type { ReactNode } from 'react';

import { X } from './icons.js';

export function DismissButton(props: { readonly onDismiss: () => void }): ReactNode {
  return (
    <Button
      size="compact-xs"
      variant="subtle"
      leftSection={<X size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
      onClick={props.onDismiss}
    >
      Dismiss
    </Button>
  );
}
