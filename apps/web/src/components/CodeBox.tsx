import { ActionIcon } from '@mantine/core';
import type { ReactNode } from 'react';

import { CopyFeedback } from './CopyFeedback.js';
import { Check, Copy } from './icons.js';
import { useCopy } from './use-copy.js';
import './code-box.css';

const ICON = 'var(--rumo-icon-md)';

export function CodeBox(props: {
  readonly label?: string;
  readonly value: string;
  readonly copyLabel: string;
  readonly help?: string;
}): ReactNode {
  const { state, copy } = useCopy(props.value);
  const copied = state === 'copied';
  return (
    <div className="rumo-token-field">
      {props.label === undefined ? null : <span className="rumo-token-label">{props.label}</span>}
      <div className="rumo-codebox">
        <code>{props.value}</code>
        <ActionIcon
          variant="subtle"
          color="var(--rumo-text-muted)"
          aria-label={props.copyLabel}
          onClick={copy}
        >
          {copied ? (
            <Check size={ICON} weight="bold" aria-hidden="true" />
          ) : (
            <Copy size={ICON} weight="bold" aria-hidden="true" />
          )}
        </ActionIcon>
      </div>
      <CopyFeedback state={state} />
      {props.help === undefined ? null : <span className="rumo-token-help">{props.help}</span>}
    </div>
  );
}
