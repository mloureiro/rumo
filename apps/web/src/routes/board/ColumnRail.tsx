import { useId, type ReactNode } from 'react';

import './board.css';
import { BOX_LOOKS, type BoardBox } from './boxes.js';
import { canDropOn } from './columns.js';
import { useColumnDrop } from './drag.js';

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
  readonly onRestore: () => void;
}): ReactNode {
  const { sections, drop: box } = props;
  const status = box === 'proposals' || box === 'closed' ? null : box;
  const drop = useColumnDrop(status ?? 'running', status !== null && canDropOn(status), box);
  const tinted = sections.some((section) => section.box === 'needs-me' && section.count !== 0);
  const summaryId = useId();
  const summary = sections
    .map(summaryOf)
    .filter((part): part is string => part !== null)
    .join('; ');
  return (
    <button
      type="button"
      ref={drop.setNodeRef}
      className="rumo-rail"
      aria-label={`Open ${sections.map((section) => BOX_LOOKS[section.box].label).join(' and ')}`}
      aria-describedby={summary === '' ? undefined : summaryId}
      data-column={box}
      data-tinted={tinted ? 'true' : undefined}
      data-over={drop.isOver ? 'true' : undefined}
      onClick={props.onRestore}
    >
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
            {section.count === null ? null : (
              <span className="rumo-rail-count">{section.count}</span>
            )}
            {section.unseen === 0 ? null : (
              <span className="rumo-rail-unseen">{section.unseen} new</span>
            )}
          </span>
        );
      })}
      {summary === '' ? null : (
        <span id={summaryId} hidden>
          {summary}
        </span>
      )}
    </button>
  );
}
