import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { Check, Clock, Key, Prohibit, Warning } from '../../components/icons.js';
import { usePhone } from '../../components/index.js';
import { EntityGlyph } from '../../components/IconGlyph.js';
import {
  countParts,
  runState,
  runWhen,
  shortId,
  taskLines,
  type RunState,
} from './automation-model.js';
import { useTaskTitles } from './feed-data.js';
import type { Feed, FeedRunView } from './feed-model.js';

const ICON = 'var(--rumo-icon-sm)';

export const FOOT_LINE =
  'Task links are kept for the newest run only; earlier runs show their counts.';
export const FOOT_LINE_PHONE = 'Task links are kept for the newest run only.';
export const unavailableLine = (machine: string): string =>
  `History needs a newer CLI on ${machine}.`;
export const noRunLine = (machine: string): string =>
  `No run yet. It first runs at ${machine}'s next check, or now with Run now.`;

export const renewLine = (machine: string): string =>
  `Renew the token in ${machine}'s feed config. Feeds are read-only here.`;

const REFUSED_TOKEN = /\b401\b|unauthori[sz]ed/i;

const OUTCOME_ICONS: Readonly<Record<RunState, ReactNode>> = {
  ok: <Check size={ICON} weight="bold" aria-hidden="true" />,
  failed: <Warning size={ICON} weight="bold" aria-hidden="true" />,
  invalid: <Prohibit size={ICON} weight="bold" aria-hidden="true" />,
};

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
                <Link key={id} to={`/tasks/${id}`} className="rumo-auto-link">
                  <EntityGlyph value={entry?.icon ?? null} />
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

function RunRow(props: {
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
        <span>{when.absolute}</span> · <span>{when.relative}</span>
      </div>
      <span className="rumo-run-outcome" data-state={state}>
        {OUTCOME_ICONS[state]}
        {OUTCOME_WORDS[state]}
      </span>
      <span className="rumo-run-counts">
        {countParts(run)
          .map((part) => `${part.count} ${part.label}`)
          .join(' · ')}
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
      <div className="rumo-feed-runs-caption">
        <strong>Last runs</strong>
        {feed.history === 'available' ? <span>Up to 10, kept by {machine}</span> : null}
      </div>
      {newest === undefined ? (
        <p className="rumo-feed-line">{noRunLine(machine)}</p>
      ) : (
        <ol className="rumo-run-list">
          {feed.runs.map((run, index) => (
            <RunRow key={run.at} run={run} now={now} titles={index === 0 ? titles : null} />
          ))}
        </ol>
      )}
      {newest !== undefined &&
      runState(newest) !== 'ok' &&
      REFUSED_TOKEN.test(newest.error ?? '') ? (
        <p className="rumo-feed-line">
          <Key size={ICON} weight="bold" aria-hidden="true" />
          {renewLine(machine)}
        </p>
      ) : null}
      {newest !== undefined && feed.history === 'unavailable' ? (
        <p className="rumo-feed-line">
          <Clock size={ICON} weight="bold" aria-hidden="true" />
          {unavailableLine(machine)}
        </p>
      ) : null}
      {feed.runs.length > 1 ? (
        <p className="rumo-feed-foot">{phone ? FOOT_LINE_PHONE : FOOT_LINE}</p>
      ) : null}
    </div>
  );
}
