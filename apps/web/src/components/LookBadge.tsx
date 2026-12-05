import { Badge, type BadgeProps, type ElementProps } from '@mantine/core';
import type { ReactNode } from 'react';

import type { BadgeLook } from './badge-maps.js';

export type LookBadgeProps = Omit<BadgeProps, 'children' | 'color' | 'leftSection' | 'variant'> &
  ElementProps<'div', keyof BadgeProps> & {
    readonly look: BadgeLook;
    readonly label?: string;
  };

export function LookBadge(props: LookBadgeProps): ReactNode {
  const { look, label, style, ...rest } = props;
  const Glyph = look.icon;
  return (
    <Badge
      tt="none"
      miw="max-content"
      variant="default"
      leftSection={<Glyph size="var(--rumo-icon-sm)" weight={look.weight} aria-hidden="true" />}
      style={[
        {
          '--badge-fz': 'var(--rumo-text-caption)',
          '--badge-color': look.color,
          '--badge-bg': look.background,
          '--badge-bd': look.border === undefined ? 'none' : `1px solid ${look.border}`,
        },
        style,
      ]}
      {...rest}
    >
      {label ?? look.label}
    </Badge>
  );
}
