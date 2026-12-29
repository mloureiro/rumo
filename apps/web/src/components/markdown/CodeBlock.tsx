import { ActionIcon } from '@mantine/core';
import { lazy, Suspense, type ReactNode } from 'react';

import { Check, Copy } from '../icons.js';
import { useCopy } from '../use-copy.js';
import { copyText, languageOf, textOf, type PreNode } from './code-text.js';
import { PlainOnError } from './PlainOnError.js';

const HighlightedCode = lazy(() => import('./HighlightedCode.js'));

const ICON = 'var(--rumo-icon-md)';
const HIGHLIGHT_LIMIT = 20_000;

export function CodeBlock(props: { readonly node?: PreNode }): ReactNode {
  const language = props.node === undefined ? null : languageOf(props.node);
  const text = props.node === undefined ? '' : textOf(props.node);
  const { state, copy } = useCopy(copyText(text));
  const plain = <code>{text}</code>;
  const labelled = language === null ? {} : { 'data-language': language };
  return (
    <div className="markdown-code" {...labelled}>
      <div className="markdown-code-head" {...labelled}>
        <ActionIcon
          variant="subtle"
          color="var(--rumo-text-muted)"
          aria-label="Copy code"
          onClick={copy}
        >
          {state === 'copied' ? (
            <Check size={ICON} weight="bold" aria-hidden="true" />
          ) : (
            <Copy size={ICON} weight="bold" aria-hidden="true" />
          )}
        </ActionIcon>
      </div>
      <pre tabIndex={0}>
        {language !== null && text.length <= HIGHLIGHT_LIMIT ? (
          <PlainOnError fallback={plain}>
            <Suspense fallback={plain}>
              <HighlightedCode language={language} text={text} />
            </Suspense>
          </PlainOnError>
        ) : (
          plain
        )}
      </pre>
    </div>
  );
}
