import { Fragment, type CSSProperties, type ReactNode } from 'react';

import { FormFailure, useFailure, type Failure } from '../../components/index.js';
import { Eye, GitMerge, GitPullRequest, LockSimple, X } from '../../components/icons.js';
import { PullRequestClosed } from '../../components/PullRequestClosed.js';
import type { TaskActions } from './task-data.js';
import { UNREADABLE_PR, type TaskPr, type TaskWatch } from './task-model.js';

const ICON = 'var(--rumo-icon-md)';

const PR_LOOKS = {
  open: { label: 'Open', icon: GitPullRequest, color: 'var(--rumo-pr-open)' },
  merged: { label: 'Merged', icon: GitMerge, color: 'var(--rumo-pr-merged)' },
  closed: { label: 'Closed', icon: null, color: 'var(--rumo-pr-closed)' },
} as const;

const lookOf = (pr: TaskPr) => (pr.state === null ? null : PR_LOOKS[pr.state]);

export function PullRequestMark(props: { readonly pr: TaskPr }): ReactNode {
  const { pr } = props;
  const look = lookOf(pr);
  const unreadable = pr.url === null && pr.label === UNREADABLE_PR;
  const Glyph = unreadable ? LockSimple : (look?.icon ?? GitPullRequest);
  const shared = {
    size: ICON,
    'aria-hidden': true,
    style: { color: (unreadable ? undefined : look?.color) ?? 'var(--rumo-text-muted)' },
  };
  return (
    <>
      {pr.state === 'closed' && !unreadable ? (
        <PullRequestClosed {...shared} />
      ) : (
        <Glyph weight="bold" {...shared} />
      )}
      {pr.url === null ? (
        <span className="rumo-task-pr-link" data-unreadable={unreadable ? '' : undefined}>
          {pr.label}
        </span>
      ) : (
        <a
          className="rumo-task-pr-link"
          href={pr.url}
          title={pr.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {pr.label}
        </a>
      )}
    </>
  );
}

function PullRequestRow(props: { readonly pr: TaskPr; readonly onRemove: () => void }): ReactNode {
  const { pr } = props;
  const look = lookOf(pr);
  return (
    <li className="rumo-task-pr" style={{ '--pr-color': look?.color } as CSSProperties}>
      <PullRequestMark pr={pr} />
      {look === null ? null : <span className="rumo-task-hidden">{look.label}</span>}
      <button
        type="button"
        className="rumo-details-remove"
        aria-label={`Remove pull request ${pr.label}`}
        onClick={props.onRemove}
      >
        <X size={ICON} weight="bold" aria-hidden="true" />
      </button>
    </li>
  );
}

const failureAfter = (failure: Failure<string> | null, id: string | null): ReactNode =>
  failure !== null && failure.key === id ? (
    <li className="rumo-failure-start">
      <FormFailure reason={failure.sentence} />
    </li>
  ) : null;

export function PullRequestList(props: {
  readonly prs: readonly TaskPr[];
  readonly actions: TaskActions;
}): ReactNode {
  const { failure, report, clear } = useFailure<string>();
  const remove = (id: string): void => {
    clear();
    void props.actions.removePr(id).then((reason) => {
      if (reason !== null) report(reason, id);
    });
  };
  return (
    <ul className="rumo-task-list">
      {props.prs.map((pr) => (
        <Fragment key={pr.id}>
          <PullRequestRow pr={pr} onRemove={() => remove(pr.id)} />
          {failureAfter(failure, pr.id)}
        </Fragment>
      ))}
    </ul>
  );
}

export function WatchList(props: {
  readonly watches: readonly TaskWatch[];
  readonly actions: TaskActions;
}): ReactNode {
  const { failure, report, clear } = useFailure<string>();
  const stop = (id: string): void => {
    clear();
    void props.actions.stopWatch(id).then((reason) => {
      if (reason !== null) report(reason, id);
    });
  };
  return (
    <ul className="rumo-task-list">
      {props.watches.map((watch, index) => (
        <Fragment key={watch.id ?? index}>
          <li className="rumo-task-watch">
            <span className="rumo-task-watch-name">
              <Eye size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
              {watch.text}
            </span>
            <button
              type="button"
              className="rumo-task-watch-stop"
              aria-label={`${watch.stopping ? 'Stopping' : 'Stop watch'} ${watch.text}`}
              disabled={watch.id === null || watch.stopping}
              onClick={() => {
                if (watch.id !== null) stop(watch.id);
              }}
            >
              {watch.stopping ? 'Stopping' : 'Stop watch'}
            </button>
          </li>
          {failureAfter(failure, watch.id)}
        </Fragment>
      ))}
    </ul>
  );
}
