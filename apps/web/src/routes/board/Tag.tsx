import type { ReactNode } from 'react';

import { HourglassSimple, Question } from '../../components/icons.js';
import type { TagSpec } from './badges.js';
import './card.css';

export function Tag(props: { readonly tag: TagSpec }): ReactNode {
  const { tag } = props;
  return (
    <span
      className="rumo-tag"
      data-kind={tag.kind}
      data-quiet={tag.kind === 'label' || tag.kind === 'question' ? undefined : 'true'}
      title={tag.title ?? tag.label}
    >
      {tag.kind === 'question' ? (
        <Question size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      ) : null}
      {tag.kind === 'waits' ? (
        <HourglassSimple size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      ) : null}
      <span className="rumo-tag-text">{tag.label}</span>
      {tag.more === undefined ? null : <span className="rumo-tag-more">+{tag.more}</span>}
    </span>
  );
}
