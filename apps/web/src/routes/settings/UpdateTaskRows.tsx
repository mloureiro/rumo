import type { UiUpdateTask } from '@rumo/contract';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { CheckCircle, WarningCircle } from '../../components/icons.js';
import type { TitleOf } from '../../updates/index.js';

const ICON = 'var(--rumo-icon-sm)';

const WORDS: Readonly<Record<NonNullable<UiUpdateTask['state']>, string>> = {
  back: 'Came back',
  missing: 'Did not come back',
  'moved-on': 'Moved on',
  nudged: 'Sent "continua"',
  unknown: 'State not known',
};

export function TaskMark({ state }: { readonly state: UiUpdateTask['state'] }): ReactNode {
  const tone = state === 'back' ? 'ok' : state === 'missing' ? 'warning' : undefined;
  const Glyph = state === 'back' ? CheckCircle : state === 'missing' ? WarningCircle : null;
  return (
    <span className="rumo-update-mark" data-tone={tone}>
      {Glyph === null ? null : <Glyph size={ICON} weight="bold" aria-hidden="true" />}
      {state === null ? 'Not back yet' : WORDS[state]}
    </span>
  );
}

export interface TaskRow {
  readonly id: string;
  readonly end: ReactNode;
  readonly note?: string | null;
}

export function UpdateTaskRows(props: {
  readonly label: string;
  readonly rows: readonly TaskRow[];
  readonly titleOf: TitleOf;
}): ReactNode {
  if (props.rows.length === 0) return null;
  return (
    <ul className="rumo-settings-rows" aria-label={props.label}>
      {props.rows.map((row) => {
        const title = props.titleOf(row.id);
        return (
          <li key={row.id} className="rumo-settings-row-item">
            <div className="rumo-settings-row-body">
              <Link
                className={`rumo-update-task${title === null ? ' rumo-mono' : ''}`}
                to={`/tasks/${encodeURIComponent(row.id)}`}
              >
                {title ?? row.id}
              </Link>
              {row.note === undefined || row.note === null ? null : (
                <span className="rumo-update-reason">{row.note}</span>
              )}
            </div>
            {row.end}
          </li>
        );
      })}
    </ul>
  );
}

export const verdictRows = (tasks: readonly UiUpdateTask[]): TaskRow[] =>
  tasks.map((task) => ({
    id: task.id,
    end: <TaskMark state={task.state} />,
    note: task.reason ?? null,
  }));
