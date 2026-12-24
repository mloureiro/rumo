import type { ReactNode } from 'react';

export function DetailsGroup(props: {
  readonly name: string;
  readonly note?: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <section className="rumo-details-group" aria-label={props.name}>
      <div className="rumo-details-head">
        <h2 className="rumo-details-title">{props.name}</h2>
        {props.note === undefined ? null : <span className="rumo-task-note">{props.note}</span>}
      </div>
      {props.children}
    </section>
  );
}
