import { toJsxRuntime } from 'hast-util-to-jsx-runtime';
import { common, createLowlight } from 'lowlight';
import { useMemo, type ReactNode } from 'react';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';

const lowlight = createLowlight(common);

export default function HighlightedCode(props: {
  readonly language: string;
  readonly text: string;
}): ReactNode {
  const { language, text } = props;
  const tree = useMemo(
    () => (lowlight.registered(language) ? lowlight.highlight(language, text) : null),
    [language, text],
  );
  return (
    <code className="hljs">
      {tree === null ? text : toJsxRuntime(tree, { Fragment, jsx, jsxs })}
    </code>
  );
}
