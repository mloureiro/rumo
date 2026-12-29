import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';

export type TaskTab = 'conversation' | 'runs' | 'details';

export const TAB_PARAM = 'tab';
export const RUN_PARAM = 'run';

export function tabSearch(current: URLSearchParams, tab: TaskTab, runId?: string): string {
  const next = new URLSearchParams(current);
  next.delete(TAB_PARAM);
  next.delete(RUN_PARAM);
  if (tab !== 'conversation') next.set(TAB_PARAM, tab);
  if (runId !== undefined) next.set(RUN_PARAM, runId);
  return next.toString();
}

export function tabOf(
  requested: string | null,
  offered: { readonly runs: boolean; readonly details: boolean },
): TaskTab {
  if (requested === 'runs' && offered.runs) return 'runs';
  if (requested === 'details' && offered.details) return 'details';
  return 'conversation';
}

export function TaskTabs(props: {
  readonly tab: TaskTab;
  readonly params: URLSearchParams;
  readonly entries: number;
  readonly runs: { readonly count: number | null } | null;
  readonly details: boolean;
}): ReactNode {
  const { tab, params, entries, runs, details } = props;
  const state: unknown = useLocation().state;
  const link = (to: TaskTab, name: string, count: number | null): ReactNode => (
    <Link
      to={{ search: tabSearch(params, to) }}
      state={state}
      className="rumo-task-tab"
      aria-current={tab === to ? 'page' : undefined}
    >
      {name}
      {count === null || count === 0 ? null : (
        <span className="rumo-task-count">{` ${count}`}</span>
      )}
    </Link>
  );
  return (
    <nav aria-label="Task views" className="rumo-task-tabs">
      {link('conversation', 'Conversation', entries)}
      {runs === null ? null : link('runs', 'Runs', runs.count)}
      {details ? link('details', 'Details', null) : null}
    </nav>
  );
}
