import { Button } from '@mantine/core';
import type { ReactNode } from 'react';

import { ArrowCounterClockwise } from '../../components/icons.js';

export function GoBack(props: {
  readonly to: string;
  readonly label?: string;
  readonly busy: boolean;
  readonly onClick: () => void;
}): ReactNode {
  return (
    <Button
      variant="default"
      className="rumo-button-accent"
      leftSection={
        <ArrowCounterClockwise size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
      }
      loading={props.busy}
      onClick={props.onClick}
    >
      {`Go back to ${props.label ?? props.to}`}
    </Button>
  );
}
