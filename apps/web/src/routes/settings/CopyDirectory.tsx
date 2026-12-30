import type { ReactNode } from 'react';

import { CopyButton } from '../../components/CopyButton.js';

export function CopyDirectory(props: { readonly path: string }): ReactNode {
  return (
    <CopyButton
      text={props.path}
      label={`Copy directory ${props.path}`}
      color="var(--rumo-text)"
      size={28}
    />
  );
}
