import { useEffect, useRef, useState, type ReactNode } from 'react';

import { Plus } from '../../../components/icons.js';
import { DetailPill } from '../../../components/index.js';
import type { Lane } from '../../../tasks/catalog-model.js';
import { DEFAULT_VALUE, laneNames, laneOptions } from '../details-model.js';

export const OTHER_LANE = 'Other lane…';

function LaneInput(props: {
  readonly value: string | null;
  readonly onCommit: (lane: string | null) => void;
  readonly onClose: (byKeyboard: boolean) => void;
}): ReactNode {
  const { value, onCommit, onClose } = props;
  const [draft, setDraft] = useState(value ?? '');
  const settled = useRef(false);
  const settle = (keep: boolean, byKeyboard: boolean): void => {
    if (settled.current) return;
    settled.current = true;
    const lane = draft.trim() === '' ? null : draft.trim();
    onClose(byKeyboard);
    if (keep && lane !== value) onCommit(lane);
  };
  return (
    <input
      className="rumo-task-input"
      aria-label="Lane"
      value={draft}
      placeholder="Any lane"
      autoFocus
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={() => settle(true, false)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') settle(true, true);
        if (event.key === 'Escape') settle(false, true);
      }}
    />
  );
}

export function LaneField(props: {
  readonly value: string | null;
  readonly machine: string | null;
  readonly lanesByMachine: ReadonlyMap<string, readonly Lane[]>;
  readonly saving: boolean;
  readonly onCommit: (lane: string | null) => void;
}): ReactNode {
  const { value, machine, lanesByMachine, saving, onCommit } = props;
  const [typing, setTyping] = useState(false);
  const refocus = useRef(false);
  const field = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (typing || !refocus.current) return;
    refocus.current = false;
    field.current?.querySelector('button')?.focus();
  }, [typing]);
  const unlisted = laneNames(lanesByMachine, machine).length === 0;
  return (
    <span className="rumo-details-lane" ref={field}>
      {typing ? (
        <LaneInput
          value={value}
          onCommit={onCommit}
          onClose={(byKeyboard) => {
            refocus.current = byKeyboard;
            setTyping(false);
          }}
        />
      ) : (
        <DetailPill
          label="Lane"
          value={value ?? DEFAULT_VALUE}
          options={laneOptions(lanesByMachine, machine, value)}
          saving={saving}
          {...(unlisted
            ? {
                action: {
                  label: OTHER_LANE,
                  icon: <Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />,
                  onPick: () => setTyping(true),
                },
              }
            : {})}
          onPick={(lane) => onCommit(lane === DEFAULT_VALUE ? null : lane)}
        />
      )}
    </span>
  );
}
