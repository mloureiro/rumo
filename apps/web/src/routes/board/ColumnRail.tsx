import { useId, type ReactNode } from 'react';

import { Columns } from '../../components/icons.js';
import './board.css';
import { BOX_LOOKS, type BoardBox } from './boxes.js';

export interface RailSection {
  readonly box: BoardBox;
  readonly count: number | null;
  readonly unseen: number;
}

const summaryOf = ({ box, count, unseen }: RailSection): string | null => {
  if (count === null) return null;
  const counted = `${BOX_LOOKS[box].label}: ${count === 1 ? '1 task' : `${count} tasks`}`;
  return unseen === 0 ? counted : `${counted}, ${unseen} new`;
};

export function ColumnRail(props: {
  readonly sections: readonly RailSection[];
  readonly drop: BoardBox;
  readonly over?: boolean;
  readonly refusing?: boolean;
  readonly onRestore: () => void;
}): ReactNode {
  const { sections, drop: box } = props;
  const tinted = sections.some((section) => section.box === 'needs-me' && section.count !== 0);
  const unseen = sections.reduce((sum, section) => sum + section.unseen, 0);
  const summaryId = useId();
  const summary = sections
    .map(summaryOf)
    .filter((part): part is string => part !== null)
    .join('; ');
  return (
    <button
      type="button"
      className="rumo-rail"
      aria-label={`Open ${sections.map((section) => BOX_LOOKS[section.box].label).join(' and ')}`}
      aria-describedby={summary === '' ? undefined : summaryId}
      data-column={box}
      data-tinted={tinted ? 'true' : undefined}
      data-drop={box}
      data-drop-end="true"
      data-over={props.over === true ? 'true' : undefined}
      data-refusing={props.refusing === true ? 'true' : undefined}
      onClick={props.onRestore}
    >
      <Columns
        className="rumo-rail-open"
        size="var(--rumo-icon-md)"
        weight="bold"
        aria-hidden="true"
      />
      {sections.map((section) => {
        const look = BOX_LOOKS[section.box];
        const Glyph = look.icon;
        return (
          <span
            key={section.box}
            className="rumo-rail-section"
            data-box={section.box}
            aria-hidden="true"
          >
            <Glyph className="rumo-col-icon" size="var(--rumo-icon-md)" weight={look.weight} />
            <span className="rumo-rail-label">{look.label}</span>
            {section.count === null || section.count === 0 ? null : (
              <span className="rumo-rail-count">{section.count}</span>
            )}
          </span>
        );
      })}
      {unseen === 0 ? null : (
        <span className="rumo-rail-unseen" aria-hidden="true">
          {unseen}
        </span>
      )}
      {summary === '' ? null : (
        <span id={summaryId} hidden>
          {summary}
        </span>
      )}
    </button>
  );
}
