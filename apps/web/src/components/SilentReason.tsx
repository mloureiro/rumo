import type { ReactNode } from 'react';

import { WarningCircle } from './icons.js';
import './silent-reason.css';

export function SilentReason(props: {
  readonly id: string;
  readonly reason: string | null;
}): ReactNode {
  return props.reason === null ? null : (
    <p id={props.id} className="rumo-silent-reason" role="status">
      <WarningCircle size="var(--rumo-icon-md)" weight="fill" aria-hidden="true" />
      <span>{props.reason}</span>
    </p>
  );
}
