import { Button } from '@mantine/core';
import type { ReactNode, RefObject } from 'react';

import { ArrowCounterClockwise } from '../../components/icons.js';
import { useTitleWhenGone } from './use-title-when-gone.js';

export function GoBack(props: {
  readonly to: string;
  readonly label?: string;
  readonly busy: boolean;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly onClick: () => void;
}): ReactNode {
  const button = useTitleWhenGone(props.headingRef);
  return (
    <Button
      ref={button}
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
