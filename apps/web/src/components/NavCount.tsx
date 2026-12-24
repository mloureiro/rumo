import { VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';

import './nav-count.css';
import { Sparkle, Warning } from './icons.js';
import { spokenProposals } from './nav-counts.js';

export type NavCountKind = 'needs-me' | 'proposals';

const SPOKEN = {
  'needs-me': (count: number) => `${count} need you`,
  proposals: spokenProposals,
  attention: (count: number) => `${count} need attention`,
} as const;

export function NavCount(props: {
  readonly kind: keyof typeof SPOKEN;
  readonly count: number;
}): ReactNode {
  const { kind, count } = props;
  if (count <= 0) return null;
  const spoken = SPOKEN[kind](count);
  return (
    <>
      <span className="rumo-nav-count" data-kind={kind} aria-hidden="true">
        {kind === 'proposals' ? <Sparkle size="11px" weight="fill" aria-hidden="true" /> : null}
        {kind === 'attention' ? (
          <Warning size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
        ) : null}
        {count}
      </span>
      <VisuallyHidden>{`, ${spoken}`}</VisuallyHidden>
    </>
  );
}
