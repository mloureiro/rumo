import type { ReactNode } from 'react';

import './form-failure.css';
import { Warning } from './icons.js';

export function FieldFailure(props: { readonly reason: string }): ReactNode {
  return (
    <span className="rumo-field-failure">
      <Warning size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      <span>{props.reason}</span>
    </span>
  );
}
