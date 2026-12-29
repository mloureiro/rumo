import { useState, type ReactNode } from 'react';

import '../../../components/chips.css';
import { Plus, X } from '../../../components/icons.js';
import { SaveMark, type SaveMarks } from '../../../components/index.js';
import { trimLabel } from '../details-model.js';
import type { TaskActions } from '../task-data.js';

export function LabelsEditor(props: {
  readonly labels: readonly string[];
  readonly marks: SaveMarks;
  readonly actions: TaskActions;
}): ReactNode {
  const { labels, marks, actions } = props;
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const close = (): void => {
    setAdding(false);
    setDraft('');
  };
  const keep = (): void => {
    const label = trimLabel(draft, labels);
    close();
    if (label !== null) void marks.apply('labels', () => actions.setLabels([...labels, label]));
  };
  return (
    <div className="rumo-task-labels">
      <ul className="rumo-chip-list">
        {labels.map((label) => (
          <li key={label} className="rumo-chip">
            <span className="rumo-chip-text" title={label}>
              {label}
            </span>
            <button
              type="button"
              className="rumo-chip-remove"
              aria-label={`Remove label ${label}`}
              onClick={() =>
                void marks.apply('labels', () =>
                  actions.setLabels(labels.filter((entry) => entry !== label)),
                )
              }
            >
              <X size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            </button>
          </li>
        ))}
        <li>
          {adding ? (
            <input
              className="rumo-task-input"
              aria-label="New label"
              value={draft}
              data-autofocus
              autoFocus
              onChange={(event) => setDraft(event.currentTarget.value)}
              onBlur={close}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  keep();
                }
                if (event.key === 'Escape') close();
              }}
            />
          ) : (
            <button type="button" className="rumo-chip-add" onClick={() => setAdding(true)}>
              <Plus size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
              New label
            </button>
          )}
        </li>
      </ul>
      <SaveMark marks={marks} name="labels" />
    </div>
  );
}
