import type { ReactNode } from 'react';

import './board.css';
import { BOX_LOOKS, type BoardBox } from './boxes.js';

export function SectionJumps(props: {
  readonly sections: readonly { readonly box: BoardBox; readonly count: number | null }[];
  readonly onJump: (box: BoardBox) => void;
}): ReactNode {
  return (
    <nav className="rumo-jumps" aria-label="Sections">
      {props.sections.map(({ box, count }) => {
        const look = BOX_LOOKS[box];
        const Glyph = look.icon;
        return (
          <button
            key={box}
            type="button"
            className="rumo-jump"
            data-box={box}
            onClick={() => props.onJump(box)}
          >
            <Glyph size="var(--rumo-icon-md)" weight={look.weight} aria-hidden="true" />
            <span>{look.label}</span>
            {count === null || count === 0 ? null : (
              <span className="rumo-jump-count">{count}</span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
