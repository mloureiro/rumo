import type { ReactNode } from 'react';

import { readState } from '../tasks/board-read.js';
import { useNow } from '../time/clock.js';
import { readTimeText } from '../time/format.js';
import './last-read.css';
import { useBoardRead } from './nav-counts.js';

export function LastRead(props: { readonly placement: 'header' | 'page' }): ReactNode {
  const { readAt, failed, shownAt } = useBoardRead();
  const now = useNow(5_000);
  const state = readState({ readAt, failed, shownAt, now });
  if (state === 'none') return null;
  const time = readTimeText(readAt, now);
  return (
    <div className="rumo-last-read" data-placement={props.placement}>
      <span
        className="rumo-last-read-text"
        data-state={state}
        aria-live="off"
        title={`Rumo last read the server at ${time}.`}
      >
        <span className="rumo-last-read-words">
          {state === 'fresh' ? 'Up to date · ' : 'Last read '}
        </span>
        <time dateTime={new Date(readAt).toISOString()}>{time}</time>
      </span>
    </div>
  );
}
