import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { CheckCircle, Clock, Info, WarningCircle } from '../../components/icons.js';
import { usePhone } from '../../components/index.js';
import { countParts, runState, runWhen, shortId, taskLines } from './automation-model.js';
import { useTaskTitles } from './feed-data.js';
import type { Feed, FeedRunView } from './feed-model.js';

const ICON = 'var(--rumo-icon-md)';

export const FOOT_LINE =
  'Task links are kept for the newest run only; earlier runs show their counts.';
export const FOOT_LINE_PHONE = 'Task links are kept for the newest run only.';
export const unavailableLine = (machine: string): string =>
  `History needs a newer CLI on ${machine}.`;
export const noRunLine = (machine: string): string =>
  `No run yet. It first runs at ${machine}'s next check, or now with Run now.`;

const OUTCOME_WORDS = { ok: 'OK', failed: 'Failed', invalid: 'Invalid' } as const;

function TaskLinks(props: {
  readonly run: FeedRunView;
  readonly titles: ReturnType<typeof useTaskTitles>;
}): ReactNode {
  const lines = taskLines(props.run.tasks);
  if (lines.length === 0) return null;
  return (
    <div className="rumo-run-tasks">
      {lines.map((line) => (
        <div key={line.outcome} className="rumo-run-task-line">
          <span className="rumo-run-task-label">{line.label}</span>
          <span className="rumo-run-task-links">
            {line.ids.map((id) => {
              const entry = props.titles.get(id);
              return entry?.missing === true ? (
                <span key={id} className="rumo-run-gone">
                  {shortId(id)}
                </span>
              ) : (
                <Link key={id} to={`/tasks/${id}`} className="rumo-run-link">
                  {entry?.title ?? shortId(id)}
                </Link>
              );
            })}
          </span>
        </div>
      ))}
    </div>
  );
}

function RunBox(props: {
  readonly run: FeedRunView;
  readonly now: number;
  readonly titles: ReturnType<typeof useTaskTitles> | null;
}): ReactNode {
  const { run, now, titles } = props;
  const state = runState(run);
  const when = runWhen(run, now);
  return (
    <li className="rumo-run">
      <div className="rumo-run-when">
        <span>{when.absolute}</span>
        <span className="rumo-run-ago">{when.relative}</span>
      </div>
      <span className="rumo-run-outcome" data-state={state}>
        {state === 'ok' ? (
          <CheckCircle size={ICON} weight="fill" aria-hidden="true" />
        ) : (
          <WarningCircle size={ICON} weight="fill" aria-hidden="true" />
        )}
        {OUTCOME_WORDS[state]}
      </span>
      <span className="rumo-run-counts">
        {countParts(run).map((part, index) => (
          <span key={part.label}>
            {index === 0 ? '' : ' · '}
            <strong>{part.count}</strong> {part.label}
          </span>
        ))}
      </span>
      {state !== 'ok' && run.error !== null ? <p className="rumo-run-error">{run.error}</p> : null}
      {titles === null ? null : <TaskLinks run={run} titles={titles} />}
    </li>
  );
}

export function FeedRuns(props: {
  readonly id: string;
  readonly feed: Feed;
  readonly machine: string;
  readonly now: number;
}): ReactNode {
  const { id, feed, machine, now } = props;
  const phone = usePhone();
  const [newest] = feed.runs;
  const titles = useTaskTitles(newest?.tasks.map((task) => task.id) ?? []);
  return (
    <div id={id} role="region" aria-label={`Runs of ${feed.name}`} className="rumo-feed-runs">
      {newest === undefined ? (
        <p className="rumo-feed-line">
          <Clock size={ICON} weight="bold" aria-hidden="true" />
          {noRunLine(machine)}
        </p>
      ) : (
        <>
          <div className="rumo-feed-runs-caption">
            <span>Last runs</span>
            {feed.history === 'available' ? <span>Up to 10, kept by {machine}</span> : null}
          </div>
          <ol className="rumo-run-list">
            {feed.runs.map((run, index) => (
              <RunBox key={run.at} run={run} now={now} titles={index === 0 ? titles : null} />
            ))}
          </ol>
          {feed.history === 'unavailable' ? (
            <p className="rumo-feed-line">
              <Info size={ICON} weight="bold" aria-hidden="true" />
              {unavailableLine(machine)}
            </p>
          ) : null}
          {feed.runs.length > 1 ? (
            <p className="rumo-feed-foot">{phone ? FOOT_LINE_PHONE : FOOT_LINE}</p>
          ) : null}
        </>
      )}
    </div>
  );
}
