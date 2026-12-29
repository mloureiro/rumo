import { Badge, type BadgeProps, type ElementProps } from '@mantine/core';
import type { ReactNode } from 'react';

import type { BadgeLook } from './badge-maps.js';

export type LookBadgeProps = Omit<BadgeProps, 'children' | 'color' | 'leftSection' | 'variant'> &
  ElementProps<'div', keyof BadgeProps> & {
    readonly look: BadgeLook;
    readonly label?: string;
    readonly shape?: 'pill' | 'tag';
  };

const SHAPES = {
  pill: {
    '--badge-height': 'var(--rumo-badge-h)',
    '--badge-fz': 'var(--rumo-text-label)',
    '--badge-padding-x': 'var(--rumo-space-2)',
    '--badge-radius': 'var(--rumo-radius-full)',
    fontWeight: 650,
  },
  tag: {
    '--badge-height': 'var(--rumo-key-h)',
    '--badge-fz': 'var(--rumo-text-tag)',
    '--badge-padding-x': '6px',
    '--badge-radius': 'var(--rumo-radius-sm)',
    fontWeight: 600,
  },
} as const;

export function LookBadge(props: LookBadgeProps): ReactNode {
  const { look, label, shape = 'pill', style, ...rest } = props;
  const Glyph = look.icon;
  return (
    <Badge
      tt="none"
      miw="max-content"
      variant="default"
      leftSection={<Glyph size="var(--rumo-icon-sm)" weight={look.weight} aria-hidden="true" />}
      style={[
        {
          ...SHAPES[shape],
          letterSpacing: 0,
          '--badge-color': look.color,
          '--badge-bg': look.background,
          '--badge-bd': 'none',
        },
        style,
      ]}
      {...rest}
    >
      {label ?? look.label}
    </Badge>
  );
}
