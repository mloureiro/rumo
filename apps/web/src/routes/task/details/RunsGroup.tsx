import type { WireTranscriptRun } from '@rumo/contract';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';

import { Terminal } from '../../../components/icons.js';
import { agoText, fullDateText, parseTime } from '../../../time/format.js';
import { runFailuresOf } from '../run-failures.js';
import type { ThreadEntry } from '../task-model.js';
import { tabSearch } from '../TaskTabs.js';
import { DetailsGroup } from './DetailsGroup.js';

const failureText = (failure: string): string =>
  `Failed: ${failure.replace(/^run failed:\s*/iu, '')}`;

const metaOf = (
  run: WireTranscriptRun,
  started: number | null,
  now: number,
  live: boolean,
): string =>
  [
    run.machine,
    started === null ? null : agoText(started, now),
    run.resumed ? 'resumed' : null,
    live ? 'live' : null,
  ]
    .filter((part) => part !== null)
    .join(' · ');

export function RunsGroup(props: {
  readonly runs: readonly WireTranscriptRun[] | undefined;
  readonly thread: readonly ThreadEntry[];
  readonly params: URLSearchParams;
  readonly live: boolean;
  readonly now: number;
}): ReactNode {
  const { runs, thread, params, live, now } = props;
  const state: unknown = useLocation().state;
  if (runs === undefined) return null;
  const failures = runFailuresOf(thread, runs);
  return (
    <DetailsGroup name="Runs" region={false} {...(runs.length === 0 ? {} : { note: runs.length })}>
      {runs.length === 0 ? (
        <p className="rumo-details-text" data-quiet="">
          No runs yet
        </p>
      ) : (
        <ul className="rumo-details-items">
          {runs.map((run, index) => {
            const started = parseTime(run.startedAt);
            const failure = failures.get(run.id);
            return (
              <li key={run.id}>
                <Link
                  className="rumo-details-run"
                  to={{ search: tabSearch(params, 'runs', run.id) }}
                  state={state}
                  title={started === null ? undefined : fullDateText(started)}
                >
                  <Terminal size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
                  <span>{`Run ${index + 1}`}</span>{' '}
                  <span className="rumo-details-run-meta">
                    {metaOf(run, started, now, live && index === runs.length - 1)}
                  </span>
                  {failure === undefined ? null : (
                    <span className="rumo-details-run-failure">{failureText(failure)}</span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </DetailsGroup>
  );
}
