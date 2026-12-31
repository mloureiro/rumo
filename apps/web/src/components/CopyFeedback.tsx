import { VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';

import type { CopyState } from './use-copy.js';
import './copy-refused.css';

export function CopyFeedback(props: { readonly state: CopyState }): ReactNode {
  return (
    <>
      <VisuallyHidden role="status">{props.state === 'copied' ? 'Copied.' : ''}</VisuallyHidden>
      {props.state === 'refused' ? (
        <span className="rumo-copy-refused" role="alert">
          The browser did not allow copying.
        </span>
      ) : null}
    </>
  );
}
