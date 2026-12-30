import { lazy, Suspense, type ReactNode } from 'react';

import { CopyButton } from '../CopyButton.js';
import { copyText, languageOf, textOf, type PreNode } from './code-text.js';
import { PlainOnError } from './PlainOnError.js';

const HighlightedCode = lazy(() => import('./HighlightedCode.js'));

const HIGHLIGHT_LIMIT = 20_000;

export function CodeBlock(props: { readonly node?: PreNode }): ReactNode {
  const language = props.node === undefined ? null : languageOf(props.node);
  const text = props.node === undefined ? '' : textOf(props.node);
  const plain = <code>{text}</code>;
  const labelled = language === null ? {} : { 'data-language': language };
  return (
    <div className="markdown-code" {...labelled}>
      <div className="markdown-code-head" {...labelled}>
        <CopyButton text={copyText(text)} label="Copy code" color="var(--rumo-text-muted)" />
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
