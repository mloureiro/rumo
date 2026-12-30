import type { ExtraProps } from 'react-markdown';

export type PreNode = NonNullable<ExtraProps['node']>;
type PreChild = PreNode['children'][number];

const LANGUAGE_PREFIX = 'language-';

const codeOf = (node: PreNode): PreNode | null => {
  const code = node.children.find(
    (child): child is PreNode => child.type === 'element' && child.tagName === 'code',
  );
  return code ?? null;
};

const textIn = (child: PreChild): string => {
  if (child.type === 'text') return child.value;
  if (child.type === 'element') return child.children.map(textIn).join('');
  return '';
};

export function languageOf(node: PreNode): string | null {
  const classes = codeOf(node)?.properties['className'];
  if (!Array.isArray(classes)) return null;
  const named = classes.find(
    (name): name is string => typeof name === 'string' && name.startsWith(LANGUAGE_PREFIX),
  );
  return named === undefined ? null : named.slice(LANGUAGE_PREFIX.length);
}

export function textOf(node: PreNode): string {
  return (codeOf(node)?.children ?? []).map(textIn).join('');
}

export function copyText(text: string): string {
  return text.endsWith('\n') ? text.slice(0, -1) : text;
}
