import { Anchor, Box } from '@mantine/core';
import { createContext, useContext, useId, useMemo, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';

import { linkRulesPlugin, type LinkRule } from './link-rules.js';
import { CodeBlock } from './markdown/CodeBlock.js';
import { TableScroll } from './markdown/TableScroll.js';
import { TaskMark } from './markdown/TaskMark.js';
import './markdown.css';

// rehype-sanitize prefixes every id but leaves in-page hrefs alone, so footnote links must carry the prefix themselves.
const SANITIZED_ID_PREFIX = 'user-content-';

const COMPONENTS: Components = {
  a: ({ href, id, 'aria-label': ariaLabel, children }) =>
    href?.startsWith('#') === true ? (
      <Anchor
        inherit
        href={`#${SANITIZED_ID_PREFIX}${href.slice(1)}`}
        {...(id === undefined ? {} : { id })}
        {...(ariaLabel === undefined ? {} : { 'aria-label': ariaLabel })}
      >
        {children}
      </Anchor>
    ) : (
      <Anchor inherit href={href} target="_blank" rel="noopener noreferrer nofollow">
        {children}
      </Anchor>
    ),
  h2: ({ children }) => <h2>{children}</h2>,
  img: ({ alt }) => <span>{alt ?? ''}</span>,
  pre: ({ node }) => <CodeBlock {...(node === undefined ? {} : { node })} />,
  table: ({ children }) => <TableScroll>{children}</TableScroll>,
  input: ({ type, checked }) => (
    <TaskMark {...(type === undefined ? {} : { type })} checked={checked === true} />
  ),
};

const LinkRulesContext = createContext<readonly LinkRule[]>([]);

export function LinkRulesProvider(props: {
  readonly rules: readonly LinkRule[];
  readonly children: ReactNode;
}): ReactNode {
  return (
    <LinkRulesContext.Provider value={props.rules}>{props.children}</LinkRulesContext.Provider>
  );
}

export function Markdown(props: { readonly children: string }): ReactNode {
  const rules = useContext(LinkRulesContext);
  const remarkPlugins = useMemo(() => [remarkGfm, linkRulesPlugin(rules)], [rules]);
  const footnotePrefix = `md-${useId().replace(/[^a-zA-Z0-9]/g, '')}-`;
  return (
    <Box className="markdown">
      <ReactMarkdown
        skipHtml
        remarkPlugins={remarkPlugins}
        remarkRehypeOptions={{ clobberPrefix: footnotePrefix }}
        rehypePlugins={[rehypeSanitize]}
        components={COMPONENTS}
      >
        {props.children}
      </ReactMarkdown>
    </Box>
  );
}
