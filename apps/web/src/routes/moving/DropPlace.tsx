import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';

import type { LabelText } from './move-words.js';
import './moving.css';

export function DropPlace(props: {
  readonly height: number;
  readonly as?: 'div' | 'li';
  readonly label?: LabelText | null;
  readonly at?: number;
  readonly empty?: boolean;
}): ReactNode {
  const Tag = props.as ?? 'div';
  const element = useRef<HTMLDivElement & HTMLLIElement>(null);
  const label = props.label ?? null;
  const followed = label !== null;
  useEffect(() => {
    if (followed) element.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [followed, props.at]);
  return (
    <Tag
      ref={element}
      className={props.empty === true ? 'rumo-drop-gap' : 'rumo-drop-place'}
      style={{ height: props.height }}
      aria-hidden="true"
    >
      {label === null ? null : <StaticLabel label={label} />}
    </Tag>
  );
}

export function StaticLabel(props: { readonly label: LabelText }): ReactNode {
  const element = useRef<HTMLDivElement>(null);
  const text = props.label.lines.join('\n');
  // Before the cards are set moving into place, so that the scroll goes to where the card ends up.
  useLayoutEffect(() => {
    element.current
      ?.closest('[data-card]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [text]);
  return (
    <div ref={element} className="rumo-drag-label" data-tone={props.label.tone}>
      {props.label.lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </div>
  );
}
