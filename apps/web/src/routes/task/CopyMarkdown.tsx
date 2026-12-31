import { VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';

import { Check, Copy } from '../../components/icons.js';
import { CopyFeedback, useCopy } from '../../components/index.js';

export function CopyMarkdown(props: { readonly text: string; readonly what: string }): ReactNode {
  const { state, copy } = useCopy(props.text);
  const Glyph = state === 'copied' ? Check : Copy;
  return (
    <>
      <button type="button" className="rumo-task-copy" data-state={state} onClick={copy}>
        <Glyph size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
        {state === 'copied' ? 'Copied ' : 'Copy '}
        <VisuallyHidden>{`${props.what} as markdown`}</VisuallyHidden>
      </button>
      <CopyFeedback state={state} />
    </>
  );
}
