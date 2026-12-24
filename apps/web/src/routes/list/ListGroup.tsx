import { useId, type ReactNode } from 'react';

import { FormFailure } from '../../components/FormFailure.js';
import { GROUP_WORDS } from './list-words.js';
import type { ListKey } from './list-filter.js';
import './list.css';

const SKELETONS = [0, 1, 2] as const;

export function ListGroup(props: {
  readonly group: ListKey;
  readonly count: number | null;
  readonly phone: boolean;
  readonly unseen?: number;
  readonly action?: ReactNode;
  readonly failure: string | null;
  readonly notice?: ReactNode;
  readonly drop?: boolean;
  readonly empty: ReactNode;
  readonly children: readonly ReactNode[];
}): ReactNode {
  const { group, count, phone, unseen = 0, children } = props;
  const { name, icon: Glyph, weight, subtitle } = GROUP_WORDS[group];
  const heading = useId();
  const loading = count === null;
  return (
    <section
      className="rumo-list-group"
      data-group={group}
      data-drop={props.drop === true ? group : undefined}
      data-tone={group}
      aria-label={loading ? name : `${name} ${count}`}
      aria-busy={loading ? 'true' : undefined}
    >
      <div className="rumo-list-head">
        <Glyph
          className="rumo-list-head-icon"
          size="var(--rumo-icon-md)"
          weight={weight}
          aria-hidden="true"
        />
        <h2 id={heading} tabIndex={-1} data-heading={group}>
          {name}
        </h2>
        {loading ? null : <span className="rumo-list-count">{count}</span>}
        {unseen === 0 ? null : <span className="rumo-list-new">{unseen} new</span>}
        {phone || subtitle === undefined || count === null || count === 0 ? null : (
          <span className="rumo-list-subtitle">{subtitle}</span>
        )}
        {props.action === undefined ? null : (
          <div className="rumo-list-head-end">{props.action}</div>
        )}
      </div>
      <FormFailure reason={props.failure} />
      {props.notice}
      {loading ? (
        <ul className="rumo-list-rows" aria-hidden="true">
          {SKELETONS.map((line) => (
            <li key={line} className="rumo-list-skeleton" />
          ))}
        </ul>
      ) : children.length > 0 ? (
        <ul className="rumo-list-rows" aria-labelledby={heading}>
          {children}
        </ul>
      ) : (
        props.empty
      )}
    </section>
  );
}
