import { ActionIcon, VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';

import { Check, Copy } from '../../components/icons.js';
import { useCopy } from '../../components/index.js';
import '../../components/copy-refused.css';

const ICON = 'var(--rumo-icon-md)';

export function CopyDirectory(props: { readonly path: string }): ReactNode {
  const { state, copy } = useCopy(props.path);
  return (
    <>
      <ActionIcon
        variant="subtle"
        color="var(--rumo-text)"
        size={28}
        aria-label={`Copy directory ${props.path}`}
        onClick={copy}
      >
        {state === 'copied' ? (
          <Check size={ICON} weight="bold" aria-hidden="true" />
        ) : (
          <Copy size={ICON} weight="bold" aria-hidden="true" />
        )}
      </ActionIcon>
      <VisuallyHidden role="status">{state === 'copied' ? 'Copied.' : ''}</VisuallyHidden>
      {state === 'refused' ? (
        <span className="rumo-copy-refused" role="alert">
          The browser did not allow copying.
        </span>
      ) : null}
    </>
  );
}
