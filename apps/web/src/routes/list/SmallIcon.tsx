import type { ReactNode } from 'react';

import { IconGlyph } from '../../components/IconGlyph.js';
import './list.css';

export function SmallIcon(props: { readonly icon: string | null | undefined }): ReactNode {
  if (props.icon === null || props.icon === undefined) return null;
  return (
    <span className="rumo-list-small-icon" aria-hidden="true">
      <IconGlyph value={props.icon} fallback={null} />
    </span>
  );
}
