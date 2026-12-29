import { useId, type ReactNode } from 'react';

import type { TitleOf } from '../../updates/index.js';

const SHOWN = 5;

export const ALL_MACHINES_TEXT = 'Running now, on all machines:';

export function CutList(props: {
  readonly ids: readonly string[];
  readonly allMachines: boolean;
  readonly titleOf: TitleOf;
  readonly machineOf: (id: string) => string | null;
}): ReactNode {
  const line = useId();
  const more = props.ids.length - SHOWN;
  return (
    <>
      {props.allMachines ? (
        <p id={line} className="rumo-update-text">
          {ALL_MACHINES_TEXT}
        </p>
      ) : null}
      <ul
        className="rumo-update-cut"
        {...(props.allMachines
          ? { 'aria-labelledby': line }
          : { 'aria-label': 'Tasks that are paused' })}
      >
        {props.ids.slice(0, SHOWN).map((id) => {
          const machine = props.machineOf(id);
          return (
            <li key={id}>
              {props.titleOf(id) ?? id}
              {machine === null ? null : <span className="rumo-settings-muted"> on {machine}</span>}
            </li>
          );
        })}
      </ul>
      {more > 0 ? <p className="rumo-update-text rumo-settings-muted">and {more} more</p> : null}
    </>
  );
}
