import type { ReactNode } from 'react';

import { SaveMark, type SaveMarks } from '../../components/index.js';

export function DetailRow(props: {
  readonly label?: string;
  readonly marks: SaveMarks;
  readonly name: string;
  readonly children: ReactNode;
  readonly note?: ReactNode;
}): ReactNode {
  return (
    <div className="rumo-task-row" data-wide={props.label === undefined ? '' : undefined}>
      {props.label === undefined ? null : (
        <span className="rumo-task-row-label">{props.label}</span>
      )}
      <div className="rumo-task-row-value">
        <div className="rumo-task-row-control">
          {props.children}
          <SaveMark marks={props.marks} name={props.name} />
        </div>
        {props.note}
      </div>
    </div>
  );
}
