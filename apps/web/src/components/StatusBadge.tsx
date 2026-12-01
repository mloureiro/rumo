import type { ReactNode } from 'react';

import { STATUS_LOOKS, type BadgeStatus } from './badge-maps.js';
import { LookBadge, type LookBadgeProps } from './LookBadge.js';

export type StatusBadgeProps = Omit<LookBadgeProps, 'look'> & {
  readonly status: BadgeStatus;
};

export function StatusBadge(props: StatusBadgeProps): ReactNode {
  const { status, ...rest } = props;
  return <LookBadge look={STATUS_LOOKS[status]} {...rest} />;
}
