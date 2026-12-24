import type { ReactNode } from 'react';

import { LockSimple } from '../../../components/icons.js';

export function LockMark(): ReactNode {
  return (
    <LockSimple
      className="rumo-details-lock"
      size="var(--rumo-icon-sm)"
      weight="bold"
      aria-hidden="true"
    />
  );
}
