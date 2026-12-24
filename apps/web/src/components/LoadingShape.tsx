import { VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';

import './loading-shape.css';

const BLOCKS = { card: [0], rows: [0, 1, 2] } as const;

export function LoadingShape(props: { readonly shape: keyof typeof BLOCKS }): ReactNode {
  return (
    <div className="rumo-loading" data-shape={props.shape}>
      {BLOCKS[props.shape].map((block) => (
        <div key={block} className="rumo-loading-block" aria-hidden="true" />
      ))}
      <VisuallyHidden>Loading…</VisuallyHidden>
    </div>
  );
}
