import { MAX_TASK_DEPENDENCIES } from '@rumo/contract';
import { useId, useRef, type ReactNode } from 'react';

import '../chips.css';
import { X } from '../icons.js';
import type { PickerScope } from './picker-model.js';
import { TaskPicker } from './TaskPicker.js';
import './task-picker.css';

export const LIMIT_REASON = 'A task can wait for twenty tasks at most.';

export interface WaitsChip {
  readonly id: string;
  readonly title: string;
  readonly mark?: ReactNode;
}

export function WaitsForControl(props: {
  readonly chips: readonly WaitsChip[];
  readonly scope: Omit<PickerScope, 'picked'>;
  readonly busy: boolean;
  readonly onAdd: (taskId: string, title: string) => void;
  readonly onRemove: (taskId: string) => void;
}): ReactNode {
  const { chips, scope, busy, onAdd, onRemove } = props;
  const reasonId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const full = chips.length >= MAX_TASK_DEPENDENCIES;

  const remove = (taskId: string): void => {
    if (busy) return;
    rootRef.current?.querySelector<HTMLElement>('.rumo-chip-add')?.focus();
    onRemove(taskId);
  };

  return (
    <div ref={rootRef} className="rumo-waits" role="group" aria-label="Waits for tasks">
      <ul className="rumo-chip-list">
        {chips.map((chip) => (
          <li key={chip.id} className="rumo-chip">
            {chip.mark}
            <span className="rumo-chip-text" data-chip-title="" title={chip.title}>
              {chip.title}
            </span>
            <button
              type="button"
              className="rumo-chip-remove"
              aria-label={`Stop waiting for ${chip.title}`}
              aria-disabled={busy ? true : undefined}
              onClick={() => remove(chip.id)}
            >
              <X size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            </button>
          </li>
        ))}
        <li>
          <TaskPicker
            scope={{ ...scope, picked: chips.map((chip) => chip.id) }}
            busy={busy}
            disabledReason={full ? LIMIT_REASON : null}
            reasonId={reasonId}
            onPick={onAdd}
          />
        </li>
      </ul>
      {full ? (
        <p id={reasonId} className="rumo-waits-note">
          {LIMIT_REASON}
        </p>
      ) : null}
    </div>
  );
}
