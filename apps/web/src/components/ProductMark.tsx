import { Anchor, Group, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { useGuardedClick } from './leave-guard.js';

const GRADIENT_ID = 'rumo-mark-gradient';

function Mark(): ReactNode {
  return (
    <svg
      viewBox="220 217 560 590"
      width="22"
      height="24"
      aria-hidden="true"
      focusable="false"
      style={{ flex: 'none' }}
    >
      <defs>
        <linearGradient
          id={GRADIENT_ID}
          gradientUnits="userSpaceOnUse"
          x1="250"
          y1="247"
          x2="780"
          y2="777"
        >
          <stop offset="0" stopColor="#FFA23A" />
          <stop offset="1" stopColor="#D9480F" />
        </linearGradient>
      </defs>
      <g fill={`url(#${GRADIENT_ID})`}>
        <rect x="250" y="247" width="150" height="150" rx="36" />
        <rect x="250" y="437" width="150" height="150" rx="36" />
        <rect x="250" y="627" width="150" height="150" rx="36" />
        <path
          d="M480 512 Q548 470 570 305 L750 512 L570 719 Q548 554 480 512 Z"
          stroke={`url(#${GRADIENT_ID})`}
          strokeWidth="60"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}

export function ProductMark({ compact = false }: { readonly compact?: boolean }): ReactNode {
  const guarded = useGuardedClick();
  return (
    <Anchor
      component={Link}
      to="/"
      onClick={guarded('/')}
      aria-label={compact ? 'Rumo' : 'Rumo, board'}
      underline="never"
      c="var(--rumo-text-strong)"
    >
      <Group component="span" gap="xs" wrap="nowrap">
        <Mark />
        {compact ? null : (
          <Text component="span" fz="var(--rumo-text-title)" fw={600} lh={1}>
            Rumo
          </Text>
        )}
      </Group>
    </Anchor>
  );
}
