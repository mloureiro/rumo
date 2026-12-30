import { ActionIcon, VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';

import { Check, Copy } from './icons.js';
import { useCopy } from './use-copy.js';
import './copy-refused.css';

const ICON = 'var(--rumo-icon-md)';

export function CopyButton(props: {
  readonly text: string;
  readonly label: string;
  readonly color: string;
  readonly size?: number;
}): ReactNode {
  const { state, copy } = useCopy(props.text);
  return (
    <>
      <ActionIcon
        variant="subtle"
        color={props.color}
        {...(props.size === undefined ? {} : { size: props.size })}
        aria-label={props.label}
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
