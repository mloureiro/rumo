import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { HourglassSimple, Question, Robot, Sparkle } from '../../components/icons.js';
import type { TagSpec } from './badges.js';
import './card.css';

export function Tag(props: { readonly tag: TagSpec }): ReactNode {
  const { tag } = props;
  if (tag.kind === 'proposals') {
    return (
      <Link
        to="/list?status=proposals"
        className="rumo-tag"
        data-kind={tag.kind}
        title={tag.label}
        aria-label={`${tag.label}, open them in List`}
        draggable={false}
      >
        <Sparkle size="var(--rumo-icon-sm)" weight="fill" aria-hidden="true" />
        <span className="rumo-tag-text">{tag.label}</span>
      </Link>
    );
  }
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
      {tag.kind === 'started-by-agent' ? (
        <Robot size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      ) : null}
      {tag.kind === 'waits' ? (
        <HourglassSimple size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      ) : null}
      <span className="rumo-tag-text">{tag.label}</span>
      {tag.more === undefined ? null : <span className="rumo-tag-more">+{tag.more}</span>}
    </span>
  );
}
