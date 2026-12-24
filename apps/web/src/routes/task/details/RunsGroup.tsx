import type { WireTranscriptRun } from '@rumo/contract';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';

import { TerminalWindow } from '../../../components/icons.js';
import { fullDateText, parseTime } from '../../../time/format.js';
import { runMeta } from '../RunsTab.js';
import { tabSearch } from '../TaskTabs.js';
import { DetailsGroup } from './DetailsGroup.js';

export function RunsGroup(props: {
  readonly runs: readonly WireTranscriptRun[];
  readonly params: URLSearchParams;
  readonly live: boolean;
  readonly now: number;
}): ReactNode {
  const { runs, params, live, now } = props;
  const state: unknown = useLocation().state;
  const newest = runs.at(-1);
  if (newest === undefined) return null;
  const started = parseTime(newest.startedAt);
  return (
    <DetailsGroup name="Latest run">
      <Link
        className="rumo-details-run"
        to={{ search: tabSearch(params, 'runs', newest.id) }}
        state={state}
        title={started === null ? undefined : fullDateText(started)}
      >
        <TerminalWindow size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
        <b>{`Run ${runs.length}`}</b>
        <span className="rumo-transcript-quiet">{runMeta(newest, started, now, live)}</span>
      </Link>
    </DetailsGroup>
  );
}
