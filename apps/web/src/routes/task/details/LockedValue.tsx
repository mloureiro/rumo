import type { ReactNode } from 'react';

import { LockMark } from './LockMark.js';

export function LockedValue(props: {
  readonly reason: string | undefined;
  readonly icon?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <span className="rumo-details-value" title={props.reason}>
      {props.icon}
      {props.children}
      <LockMark />
    </span>
  );
}
