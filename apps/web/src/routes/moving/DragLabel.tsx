import type { ReactNode } from 'react';

import type { LabelText } from './move-words.js';
import './moving.css';

export function DragLabel(props: { readonly label: LabelText | null }): ReactNode {
  const { label } = props;
  if (label === null) return null;
  return (
    <div className="rumo-drag-label" data-tone={label.tone}>
      {label.lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </div>
  );
}
