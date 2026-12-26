import { VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';

import './loading-shape.css';

const BLOCKS = { board: [0], card: [0], rows: [0, 1, 2] } as const;
const BOARD_LINES = [0, 1, 2] as const;
const WORDS = 'Loading…';

export function LoadingShape(props: {
  readonly shape: keyof typeof BLOCKS;
  readonly quiet?: boolean;
}): ReactNode {
  return (
    <div className="rumo-loading" data-shape={props.shape}>
      {BLOCKS[props.shape].map((block) => (
        <div key={block} className="rumo-loading-block" aria-hidden="true">
          {props.shape === 'board'
            ? BOARD_LINES.map((line) => <span key={line} className="rumo-loading-line" />)
            : null}
        </div>
      ))}
      {props.quiet === true ? null : <VisuallyHidden>{WORDS}</VisuallyHidden>}
    </div>
  );
}

export function LoadingWords(): ReactNode {
  return (
    <div className="rumo-loading rumo-loading-words">
      <VisuallyHidden>{WORDS}</VisuallyHidden>
    </div>
  );
}
