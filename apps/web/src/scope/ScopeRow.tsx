import { Skeleton } from '@mantine/core';
import { useId, type ReactNode, type Ref } from 'react';

import { Check } from '../components/icons.js';
import { NavCount } from '../components/NavCount.js';
import { NO_COUNTS, spokenProposals, type NavCounts } from '../components/nav-counts.js';
import { Notice } from '../components/Notice.js';
import { RetryButton } from '../components/LoadFailed.js';

export function ScopeColumn(props: {
  readonly title: string;
  readonly narrow?: boolean;
  readonly children: ReactNode;
  readonly ref?: Ref<HTMLElement>;
}): ReactNode {
  const id = useId();
  return (
    <section
      ref={props.ref}
      className="rumo-scope-column"
      data-scope-column=""
      data-narrow={props.narrow === true ? '' : undefined}
      aria-labelledby={id}
    >
      <h2 className="rumo-overline rumo-scope-title" id={id}>
        {props.title}
      </h2>
      {props.children}
    </section>
  );
}

export function ScopeRow(props: {
  readonly label: string;
  readonly accessibleName?: string;
  readonly glyph: ReactNode;
  readonly current?: boolean;
  readonly autoFocus?: boolean;
  readonly status?: { readonly text: string; readonly tone: 'online' | 'silent' } | null;
  readonly open?: number | null;
  readonly counts?: NavCounts;
  readonly tone?: 'action';
  readonly whole?: boolean;
  readonly expanded?: boolean;
  readonly trailing?: ReactNode;
  readonly onClick: () => void;
}): ReactNode {
  const { label, current = false, status = null, open = null, counts = NO_COUNTS } = props;
  const check = <Check size="var(--rumo-icon-md)" weight="bold" />;
  const checkAsGlyph = current && props.whole === true;
  const name = [
    label,
    status?.text,
    open === null || open === 0 ? null : `${open} open ${open === 1 ? 'task' : 'tasks'}`,
    counts.needsMe === 0 ? null : `${counts.needsMe} need you`,
    counts.proposals === 0 ? null : spokenProposals(counts.proposals),
  ]
    .filter((part) => part !== null && part !== undefined)
    .join(', ');
  return (
    <button
      type="button"
      className="rumo-scope-row"
      data-scope-item=""
      data-tone={props.tone}
      data-whole={props.whole === true ? '' : undefined}
      title={props.whole === true || props.tone === 'action' ? undefined : label}
      data-autofocus={(current && props.autoFocus === true) || undefined}
      aria-current={current ? 'true' : undefined}
      aria-expanded={props.expanded}
      aria-label={props.accessibleName ?? name}
      onClick={props.onClick}
    >
      <span className="rumo-scope-glyph" aria-hidden="true">
        {checkAsGlyph ? check : props.glyph}
      </span>
      <span className="rumo-scope-name">{label}</span>
      <span className="rumo-scope-marks" aria-hidden="true">
        {status === null ? null : (
          <span className="rumo-scope-status" data-tone={status.tone}>
            {status.text}
          </span>
        )}
        {open === null || open === 0 ? null : <span className="rumo-scope-open">{open}</span>}
        <NavCount kind="needs-me" count={counts.needsMe} />
        <NavCount kind="proposals" count={counts.proposals} />
        {current && !checkAsGlyph ? check : null}
        {props.trailing}
      </span>
    </button>
  );
}

export function ScopeSkeleton(): ReactNode {
  return (
    <div role="status" aria-label="Loading">
      {[0, 1, 2].map((row) => (
        <Skeleton key={row} className="rumo-scope-skeleton" />
      ))}
    </div>
  );
}

export function ScopeFailure(props: {
  readonly children: ReactNode;
  readonly busy: boolean;
  readonly onRetry: () => void;
}): ReactNode {
  return (
    <div className="rumo-scope-failure">
      <Notice tone="danger" action={<RetryButton busy={props.busy} onClick={props.onRetry} />}>
        {props.children}
      </Notice>
    </div>
  );
}
