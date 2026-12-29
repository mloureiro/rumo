import { Button } from '@mantine/core';
import { useCallback, useRef, type ReactNode } from 'react';

import { CaretDown, CaretRight, GitMerge, Prohibit } from '../../components/icons.js';
import { LoadFailed, LoadingShape } from '../../components/index.js';
import type { OfflineMachine } from '../../components/machines/index.js';
import { DropPlace } from '../moving/DropPlace.js';
import type { LabelText } from '../moving/move-words.js';
import { useMakeRoom } from '../moving/use-make-room.js';
import './board.css';
import { BOX_LOOKS, type BoardBox } from './boxes.js';
import { CardView } from './CardView.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import { EmptyColumnBox } from './EmptyColumnBox.js';
import { useNameAlone } from './use-name-alone.js';

export interface LoadFailure {
  readonly key: string;
  readonly message: string;
  readonly retry: () => Promise<unknown>;
}

export interface ColumnViewProps {
  readonly box: BoardBox;
  readonly cards: readonly BoardCard[];
  readonly now: number;
  readonly projectNameFor: (card: BoardCard) => string | null;
  readonly serverNameFor: (card: BoardCard) => string | null;
  readonly usageHoldFor: (card: BoardCard) => number | null;
  readonly offlineFor: (card: BoardCard) => OfflineMachine | null;
  readonly unseen?: number;
  readonly mergedCount?: number;
  readonly onMoveMerged?: () => void;
  readonly movingMerged?: number;
  readonly loading?: boolean;
  readonly unloaded?: boolean;
  readonly failures?: readonly LoadFailure[];
  readonly layout?: 'column' | 'section';
  readonly collapsed?: boolean;
  readonly onToggle?: () => void;
  readonly actions?: ReactNode;
  readonly rest?: ReactNode;
  readonly over?: boolean;
  readonly refusal?: string | null;
  readonly place?: {
    readonly index: number;
    readonly height: number;
    readonly label?: LabelText | null;
    readonly empty?: boolean;
  } | null;
  readonly held?: { readonly uid: string; readonly note: LabelText | null } | null;
  readonly lifted?: string | null;
  readonly dragging?: boolean;
  readonly errorFor?: (card: BoardCard) => string | null;
}

function Heading(props: {
  readonly box: BoardBox;
  readonly count: number | null;
  readonly unseen: number;
}): ReactNode {
  const { box, count, unseen } = props;
  const look = BOX_LOOKS[box];
  const Glyph = look.icon;
  return (
    <>
      <Glyph
        className="rumo-col-icon"
        size="var(--rumo-icon-md)"
        weight={look.weight}
        aria-hidden="true"
      />
      <span className="rumo-col-label">{look.label}</span>
      {count === null || count === 0 ? null : <span className="rumo-col-count">{count}</span>}
      {unseen === 0 ? null : <span className="rumo-col-new">{unseen} new</span>}
    </>
  );
}

export function ColumnView(props: ColumnViewProps): ReactNode {
  const { box, cards, now, projectNameFor, serverNameFor, usageHoldFor, offlineFor } = props;
  const layout = props.layout ?? 'column';
  const loading = props.loading === true;
  const unloaded = props.unloaded === true;
  const failures = props.failures ?? [];
  const label = BOX_LOOKS[box].label;
  const over = props.over === true;
  const refusal = props.refusal ?? null;
  const place = props.place ?? null;
  const collapsible = props.onToggle !== undefined;
  const collapsed = collapsible && props.collapsed === true;
  const unknown = box === 'closed' && failures.length > 0 && cards.length === 0;
  const counted = !loading && !unloaded && !unknown;
  const tinted = !loading && box === 'needs-me' && cards.length > 0;
  const heading = (
    <Heading box={box} count={counted ? cards.length : null} unseen={props.unseen ?? 0} />
  );
  const merged = props.mergedCount ?? 0;
  const moving = props.movingMerged !== undefined;
  const body = useRef<HTMLDivElement>(null);
  useMakeRoom(body, props.dragging === true);
  const head = useRef<HTMLElement | null>(null);
  const setHead = useCallback((node: HTMLElement | null) => {
    head.current = node;
  }, []);
  const alone = useNameAlone(head, body, layout === 'column' && !collapsed);
  const leaveButton = useCallback(
    (node: HTMLButtonElement | null) => () => {
      if (node === null || node !== document.activeElement) return;
      head.current?.focus();
      head.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },
    [],
  );
  const Caret = collapsed ? CaretRight : CaretDown;
  const items = cards.map((card) => (
    <CardView
      key={cardUid(card)}
      card={card}
      now={now}
      projectName={projectNameFor(card)}
      serverName={serverNameFor(card)}
      usageHoldUntil={usageHoldFor(card)}
      offline={offlineFor(card)}
      away={props.lifted === cardUid(card)}
      picked={props.held?.uid === cardUid(card)}
      note={props.held?.uid === cardUid(card) ? props.held.note : null}
      error={props.errorFor?.(card) ?? null}
    />
  ));
  if (place !== null) {
    const staying = cards.filter(
      (card) => cardUid(card) !== props.lifted && cardUid(card) !== props.held?.uid,
    );
    const next = staying[place.index];
    const at = next === undefined ? items.length : cards.indexOf(next);
    items.splice(
      at,
      0,
      <DropPlace
        key="drop-place"
        height={place.height}
        label={place.label ?? null}
        at={place.index}
        empty={place.empty === true}
      />,
    );
  }
  return (
    <section
      aria-label={counted ? `${label} ${cards.length}` : label}
      aria-busy={loading && !collapsed ? 'true' : undefined}
      className="rumo-col"
      data-column={box}
      data-layout={layout}
      data-tinted={tinted ? 'true' : undefined}
      data-drop={box}
      data-drop-end={collapsed ? 'true' : undefined}
      data-over={over ? 'true' : undefined}
      data-refusing={refusal === null ? undefined : 'true'}
      data-empty={!loading && !unloaded && cards.length === 0 ? 'true' : undefined}
    >
      {collapsible ? (
        <button
          ref={setHead}
          type="button"
          className="rumo-col-head"
          aria-expanded={!collapsed}
          onClick={props.onToggle}
        >
          {heading}
          <Caret
            className="rumo-col-caret"
            size="var(--rumo-icon-md)"
            weight="bold"
            aria-hidden="true"
          />
        </button>
      ) : (
        <div
          ref={setHead}
          className="rumo-col-head"
          tabIndex={-1}
          data-alone={alone ? 'true' : undefined}
        >
          {heading}
          {props.actions}
        </div>
      )}
      {refusal === null ? null : (
        <div className="rumo-col-refusal-anchor">
          <p className="rumo-col-refusal">
            <Prohibit size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            <span>{refusal}</span>
          </p>
        </div>
      )}
      {collapsed ? null : (
        <div ref={body} className="rumo-col-body">
          {merged === 0 && !moving ? null : (
            <Button
              ref={leaveButton}
              className="rumo-col-merged"
              variant="subtle"
              size="compact-sm"
              fullWidth
              leftSection={<GitMerge size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
              aria-disabled={moving || undefined}
              {...(moving ? { 'data-disabled': true } : {})}
              onClick={() => {
                if (!moving) props.onMoveMerged?.();
              }}
            >
              Move merged to Done ({props.movingMerged ?? merged})
            </Button>
          )}
          {failures.map((failure) => (
            <LoadFailed key={failure.key} onRetry={failure.retry}>
              {failure.message}
            </LoadFailed>
          ))}
          {loading ? (
            <LoadingShape shape="board" quiet />
          ) : cards.length > 0 || place !== null ? (
            items
          ) : unloaded || failures.length > 0 ? null : (
            <EmptyColumnBox box={box} />
          )}
        </div>
      )}
      {props.rest}
    </section>
  );
}
