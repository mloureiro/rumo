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

export function Locked(props: {
  readonly reason: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  if (props.reason === undefined) return props.children;
  return (
    <fieldset className="rumo-details-locked" disabled title={props.reason}>
      {props.children}
      <LockMark />
    </fieldset>
  );
}
