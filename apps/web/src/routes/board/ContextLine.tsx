import { Box } from '@mantine/core';
import type { ReactNode } from 'react';

import { tokensText, type ContextLimit } from '../../tasks/context-model.js';

export function ContextLine(props: { readonly limit: ContextLimit }): ReactNode {
  const { limit } = props;
  return (
    <Box
      role="progressbar"
      aria-label="Context usage"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={limit.percent}
      aria-valuetext={`${limit.percent}% of ${tokensText(limit.window)} tokens`}
      h={3}
      bg="var(--rumo-border-subtle)"
      style={{ borderRadius: 2, overflow: 'hidden' }}
    >
      <Box h="100%" w={`${limit.percent}%`} bg="var(--rumo-status-running)" />
    </Box>
  );
}
