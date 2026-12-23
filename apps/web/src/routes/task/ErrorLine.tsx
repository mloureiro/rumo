import { Button } from '@mantine/core';
import { useId, useState, type ReactNode } from 'react';

import { ArrowCounterClockwise, CaretDown, WarningCircle, X } from '../../components/icons.js';
import { agoText } from '../../time/format.js';
import type { TaskError } from './task-errors.js';

const ICON = 'var(--rumo-icon-md)';

const metaOf = (error: TaskError, now: number): string =>
  [error.machine, error.at === null ? null : agoText(error.at, now)]
    .filter((part): part is string => part !== null)
    .join(' · ');

export function ErrorLine(props: {
  readonly errors: readonly TaskError[];
  readonly now: number;
  readonly phone: boolean;
  readonly busy: boolean;
  readonly onRerun: (() => void) | null;
  readonly onRetry: (() => void) | null;
  readonly onDismiss: () => void;
}): ReactNode {
  const { errors, now, phone, busy } = props;
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const [first, ...others] = errors;
  if (first === undefined) return null;

  const meta = metaOf(first, now);
  const run =
    first.source === 'run' && props.onRerun !== null ? (
      <Button
        size="compact-sm"
        variant="default"
        disabled={busy}
        leftSection={<ArrowCounterClockwise size={ICON} weight="bold" aria-hidden="true" />}
        onClick={props.onRerun}
      >
        Re-run fresh
      </Button>
    ) : null;
  const retry =
    first.source === 'action' && props.onRetry !== null ? (
      <Button size="compact-sm" variant="default" disabled={busy} onClick={props.onRetry}>
        Try again
      </Button>
    ) : null;
  const actions = run ?? retry;
  const expandable = others.length > 0 || first.detail !== null || (phone && actions !== null);

  return (
    <div className="rumo-task-error">
      <div className="rumo-task-error-line">
        <WarningCircle size={ICON} weight="bold" aria-hidden="true" />
        <p className="rumo-task-error-sentence" role="alert" title={first.sentence}>
          {first.sentence}
        </p>
        {meta === '' || phone ? null : <span className="rumo-task-error-meta">{meta}</span>}
        {phone ? null : actions}
        {expandable ? (
          <Button
            size="compact-sm"
            variant="subtle"
            color="var(--rumo-text)"
            aria-expanded={open}
            aria-controls={detailsId}
            rightSection={<CaretDown size={ICON} weight="bold" aria-hidden="true" />}
            onClick={() => setOpen((current) => !current)}
          >
            Details
          </Button>
        ) : null}
        {first.source === 'action' ? (
          <button
            type="button"
            className="rumo-task-icon-button"
            aria-label="Dismiss the error"
            onClick={props.onDismiss}
          >
            <X size={ICON} weight="bold" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {expandable ? (
        <div id={detailsId} className="rumo-task-error-details" hidden={!open}>
          {phone && meta !== '' ? <p>{meta}</p> : null}
          {first.detail === null ? (
            <p>{first.sentence}</p>
          ) : (
            <pre className="rumo-task-error-note">{first.detail}</pre>
          )}
          {others.map((error) => (
            <div key={error.source}>
              <p className="rumo-task-error-other">{error.sentence}</p>
              {metaOf(error, now) === '' ? null : <p>{metaOf(error, now)}</p>}
              {error.detail === null ? null : (
                <pre className="rumo-task-error-note">{error.detail}</pre>
              )}
            </div>
          ))}
          {phone && actions !== null ? (
            <div className="rumo-task-error-actions">{actions}</div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
