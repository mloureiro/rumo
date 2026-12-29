import { Kbd } from '@mantine/core';
import type { ReactNode } from 'react';

import { DotsSixVertical } from '../../components/icons.js';
import './moving.css';

export function DragHint(props: { readonly title: string }): ReactNode {
  return (
    <div className="rumo-drag-hint" aria-hidden="true">
      <DotsSixVertical size="var(--rumo-icon-sm)" weight="bold" />
      <span>Moving</span>
      <b>{props.title}</b>
      <span className="rumo-drag-hint-key">
        · <Kbd>Esc</Kbd> cancels
      </span>
    </div>
  );
}
