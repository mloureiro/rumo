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
  const content = useMemo(
    () =>
      lowlight.registered(language)
        ? toJsxRuntime(lowlight.highlight(language, text), { Fragment, jsx, jsxs })
        : text,
    [language, text],
  );
  return <code className="hljs">{content}</code>;
}
