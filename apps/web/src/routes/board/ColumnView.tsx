import { Button } from '@mantine/core';
import type { TaskStatus } from '@rumo/contract';
import type { ReactNode } from 'react';

import { STATUS_LOOKS } from '../../components/badge-maps.js';
import { CaretDown, CaretRight, CheckCircle } from '../../components/icons.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import './board.css';
import { CardView } from './CardView.js';
import type { CardEditValue } from './CardEditDialog.js';
import { cardUid, type BoardCard, type OfflineMachine } from './card-model.js';
import { COLUMN_LABELS, canDropOn } from './columns.js';
import { useColumnDrop } from './drag.js';
import { EmptyColumnBox } from './EmptyColumnBox.js';

export interface ColumnViewProps {
  readonly status: TaskStatus;
  readonly cards: readonly BoardCard[];
  readonly now: number;
  readonly projectNameFor: (card: BoardCard) => string | null;
  readonly serverNameFor: (card: BoardCard) => string | null;
  readonly usageHoldFor: (card: BoardCard) => number | null;
  readonly offlineFor: (card: BoardCard) => OfflineMachine | null;
  readonly onEdit: (card: BoardCard, value: CardEditValue) => void;
  readonly mergedCount?: number;
  readonly onMoveMerged?: () => void;
  readonly loading?: boolean;
  readonly layout?: 'column' | 'section';
  readonly plain?: boolean;
  readonly collapsed?: boolean;
  readonly onToggle?: () => void;
  readonly control?: ReactNode;
}

function Heading(props: {
  readonly status: TaskStatus;
  readonly count: number | null;
  readonly tinted: boolean;
}): ReactNode {
  const { status, count, tinted } = props;
  const look = STATUS_LOOKS[status];
  const Glyph = look.icon;
  return (
    <>
      {tinted ? (
        <StatusBadge status={status} />
      ) : (
        <>
          <Glyph
            className="rumo-col-icon"
            size="var(--rumo-icon-md)"
            weight={look.weight}
            aria-hidden="true"
          />
          <span className="rumo-col-label">{COLUMN_LABELS[status]}</span>
        </>
      )}
      {count === null ? null : <span className="rumo-col-count">{count}</span>}
    </>
  );
}

export function ColumnView(props: ColumnViewProps): ReactNode {
  const { status, cards, now, projectNameFor, serverNameFor, usageHoldFor, offlineFor, onEdit } =
    props;
  const layout = props.layout ?? 'column';
  const loading = props.loading === true;
  const drop = useColumnDrop(status, canDropOn(status));
  const tinted = status === 'needs-me' && cards.length > 0;
  const collapsible = props.onToggle !== undefined;
  const collapsed = collapsible && props.collapsed === true;
  const heading = <Heading status={status} count={loading ? null : cards.length} tinted={tinted} />;
  const merged = props.mergedCount ?? 0;
  return (
    <section
      aria-label={loading ? COLUMN_LABELS[status] : `${COLUMN_LABELS[status]} ${cards.length}`}
      aria-busy={loading ? 'true' : undefined}
      ref={drop.setNodeRef}
      className="rumo-col"
      data-column={status}
      data-layout={layout}
      data-variant={status === 'waiting' ? 'waiting' : undefined}
      data-tinted={tinted ? 'true' : undefined}
      data-over={drop.isOver ? 'true' : undefined}
      data-empty={!loading && cards.length === 0 ? 'true' : undefined}
    >
      {collapsible ? (
        <button
          type="button"
          className="rumo-col-head"
          aria-expanded={!collapsed}
          onClick={props.onToggle}
        >
          {heading}
          {collapsed ? (
            <CaretRight
              className="rumo-col-caret"
              size="var(--rumo-icon-md)"
              weight="bold"
              aria-hidden="true"
            />
          ) : (
            <CaretDown
              className="rumo-col-caret"
              size="var(--rumo-icon-md)"
              weight="bold"
              aria-hidden="true"
            />
          )}
        </button>
      ) : (
        <div className="rumo-col-head">
          {heading}
          {props.control}
        </div>
      )}
      {collapsed ? null : (
        <div className="rumo-col-body">
          {loading ? (
            <div className="rumo-col-skeleton" aria-hidden="true" />
          ) : cards.length === 0 ? (
            <EmptyColumnBox status={status} over={drop.isOver} plain={props.plain === true} />
          ) : (
            cards.map((card) => (
              <CardView
                key={cardUid(card)}
                card={card}
                now={now}
                projectName={projectNameFor(card)}
                serverName={serverNameFor(card)}
                usageHoldUntil={usageHoldFor(card)}
                offline={offlineFor(card)}
                onEdit={onEdit}
              />
            ))
          )}
          {merged === 0 ? null : (
            <Button
              variant="subtle"
              size="compact-sm"
              leftSection={
                <CheckCircle size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
              }
              onClick={props.onMoveMerged}
            >
              Move merged to Done ({merged})
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
