import { Button } from '@mantine/core';
import type { ReactNode } from 'react';

import './form-sheet.css';

export function SheetBar(props: {
  readonly title: string;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <div className="rumo-sheet-bar">
      <Button variant="subtle" onClick={props.onClose}>
        Cancel
      </Button>
      <span className="rumo-sheet-title">{props.title}</span>
    </div>
  );
}
