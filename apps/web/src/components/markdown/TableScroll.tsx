import type { ReactNode } from 'react';

export function TableScroll(props: { readonly children?: ReactNode }): ReactNode {
  return (
    <div className="markdown-table" role="region" aria-label="Table" tabIndex={0}>
      <table>{props.children}</table>
    </div>
  );
}
