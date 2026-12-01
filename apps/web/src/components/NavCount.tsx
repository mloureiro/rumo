import { VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';

import './nav-count.css';
import { Sparkle } from './icons.js';

export type NavCountKind = 'needs-me' | 'proposals';

export function NavCount(props: {
  readonly kind: NavCountKind;
  readonly count: number;
}): ReactNode {
  const { kind, count } = props;
  if (count <= 0) return null;
  const spoken = kind === 'needs-me' ? `${count} need you` : `${count} new proposals`;
  return (
    <>
      <span className="rumo-nav-count" data-kind={kind} aria-hidden="true">
        {kind === 'proposals' ? <Sparkle size="11px" weight="fill" aria-hidden="true" /> : null}
        {count}
      </span>
      <VisuallyHidden>{`, ${spoken}`}</VisuallyHidden>
    </>
  );
}
