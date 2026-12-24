import type { ReactNode } from 'react';

import './moving.css';

export function DropPlace(props: {
  readonly height: number;
  readonly as?: 'div' | 'li';
}): ReactNode {
  const Tag = props.as ?? 'div';
  return <Tag className="rumo-drop-place" style={{ height: props.height }} aria-hidden="true" />;
}
