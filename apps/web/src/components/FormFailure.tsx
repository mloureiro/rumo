import type { ReactNode } from 'react';

import './form-failure.css';
import { WarningCircle } from './icons.js';

export function FormFailure(props: { readonly reason: string | null }): ReactNode {
  return props.reason === null ? null : (
    <p className="rumo-form-failure" role="alert">
      <WarningCircle size="var(--rumo-icon-md)" weight="fill" aria-hidden="true" />
      <span>{props.reason}</span>
    </p>
  );
}
