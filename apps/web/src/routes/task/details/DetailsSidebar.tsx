import type { WireTranscriptRun } from '@rumo/contract';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { OfflineMachine } from '../../../components/machines/index.js';
import { CaretLeft, CaretRight } from '../../../components/icons.js';
import { type SaveMarks } from '../../../components/index.js';
import { deviceStore } from '../../../storage/index.js';
import { useContextUsage } from '../ContextBar.js';
import type { TaskActions, TaskData } from '../task-data.js';
import type { TaskView } from '../task-model.js';
import { ContextGroup } from './ContextGroup.js';
import { OriginGroup } from './OriginGroup.js';
import { PullRequestsGroup } from './PullRequestsGroup.js';
import { RelationsGroup } from './RelationsGroup.js';
import { RunsGroup } from './RunsGroup.js';
import { SettingsGroup } from './SettingsGroup.js';
import { WatchesGroup } from './WatchesGroup.js';
import './details.css';

export const DETAILS_KEY = 'task-details';

function useCollapsed(): readonly [boolean, (next: boolean) => void] {
  const [collapsed, setCollapsed] = useState(() => deviceStore().get(DETAILS_KEY) === 'bar');
  return [
    collapsed,
    (next) => {
      deviceStore().set(DETAILS_KEY, next ? 'bar' : 'open');
      setCollapsed(next);
    },
  ];
}

export function DetailsSidebar(props: {
  readonly view: TaskView;
  readonly data: TaskData;
  readonly actions: TaskActions;
  readonly marks: SaveMarks;
  readonly taskId: string;
  readonly live: boolean;
  readonly compact: boolean;
  readonly projectName: string | null;
  readonly offline: OfflineMachine | null;
  readonly halted: boolean;
  readonly runs: readonly WireTranscriptRun[] | undefined;
  readonly params: URLSearchParams;
  readonly now: number;
}): ReactNode {
  const { view, data, actions, marks, taskId, live, compact, now } = props;
  const usage = useContextUsage(data, taskId, live);
  const [collapsed, setCollapsed] = useCollapsed();
  const toggle = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);
  useEffect(() => {
    if (!toggled.current) return;
    toggled.current = false;
    toggle.current?.focus();
  }, [collapsed]);
  const collapse = (next: boolean): void => {
    toggled.current = true;
    setCollapsed(next);
  };

  const groups = (
    <>
      <SettingsGroup
        view={view}
        data={data}
        actions={actions}
        marks={marks}
        projectName={props.projectName}
        offline={props.offline}
        lastRun={props.runs?.at(-1) ?? null}
        now={now}
      />
      <ContextGroup usage={usage} />
      <RelationsGroup
        view={view}
        data={data}
        actions={actions}
        marks={marks}
        projectName={props.projectName}
      />
      <PullRequestsGroup view={view} actions={actions} />
      <WatchesGroup view={view} actions={actions} />
      <RunsGroup
        runs={props.runs}
        thread={view.thread}
        params={props.params}
        live={view.task.status === 'running' && !props.halted}
        now={now}
      />
      <OriginGroup view={view} now={now} />
    </>
  );

  if (compact) {
    return (
      <section className="rumo-details rumo-details-tab" aria-label="Details">
        {groups}
      </section>
    );
  }
  const percent = usage?.limit?.percent;
  return (
    <aside
      className="rumo-details"
      aria-label="Details"
      data-collapsed={collapsed ? '' : undefined}
    >
      {collapsed ? (
        <button
          ref={toggle}
          type="button"
          className="rumo-details-bar"
          aria-label={
            percent === undefined ? 'Show details' : `Show details, ${percent}% context used`
          }
          onClick={() => collapse(false)}
        >
          <CaretLeft size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
          <span className="rumo-details-bar-name">Details</span>
          {percent === undefined ? null : (
            <span className="rumo-details-bar-count">{percent}%</span>
          )}
        </button>
      ) : (
        <>
          <button
            ref={toggle}
            type="button"
            className="rumo-task-icon-button rumo-details-hide"
            aria-label="Hide details"
            title="Hide details"
            onClick={() => collapse(true)}
          >
            <CaretRight size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
          </button>
          {groups}
        </>
      )}
    </aside>
  );
}
