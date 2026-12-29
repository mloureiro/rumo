import type { ReactNode } from 'react';

import { CheckSquare, Square } from '../icons.js';

const ICON = 'var(--rumo-icon-md)';

export function TaskMark(props: { readonly type?: string; readonly checked?: boolean }): ReactNode {
  if (props.type !== 'checkbox') return null;
  return props.checked === true ? (
    <CheckSquare
      className="markdown-task-done"
      size={ICON}
      weight="bold"
      role="img"
      aria-label="Done"
    />
  ) : (
    <Square
      className="markdown-task-open"
      size={ICON}
      weight="bold"
      role="img"
      aria-label="Not done"
    />
  );
}
