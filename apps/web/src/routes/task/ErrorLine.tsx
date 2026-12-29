import { Button } from '@mantine/core';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  CaretDown,
  Shuffle,
  Warning,
  X,
} from '../../components/icons.js';
import { restOfNote } from '../../tasks/failure.js';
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
  readonly compact: boolean;
  readonly phone: boolean;
  readonly busy: boolean;
  readonly onRerun: (() => void) | null;
  readonly onRetry: (() => void) | null;
  readonly onDismiss: () => void;
  readonly onRunsOn?: (() => void) | undefined;
}): ReactNode {
  const { errors, now, compact, phone, busy, onRerun, onRetry, onRunsOn } = props;
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const sentence = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  const [first, ...others] = errors;
  const shown = first?.sentence;
  useLayoutEffect(() => {
    const element = sentence.current;
    if (compact || element === null) return undefined;
    const measure = (): void => setCut(element.scrollWidth > element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [compact, shown]);
  if (first === undefined) return null;

  const actionOf = (error: TaskError): ReactNode => {
    if (error.source === 'run' && onRerun !== null) {
      return (
        <Button
          className="rumo-task-slim-button"
          size="compact-sm"
          variant="default"
          disabled={busy}
          leftSection={<ArrowCounterClockwise size={ICON} weight="bold" aria-hidden="true" />}
          onClick={onRerun}
        >
          Re-run fresh
        </Button>
      );
    }
    if (error.source === 'action' && onRetry !== null) {
      return (
        <Button
          className="rumo-task-slim-button"
          size="compact-sm"
          variant="default"
          disabled={busy}
          leftSection={<ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />}
          onClick={onRetry}
        >
          Try again
        </Button>
      );
    }
    return null;
  };
  const note = (text: string): ReactNode => <pre className="rumo-task-error-note">{text}</pre>;
  const below = (action: ReactNode): ReactNode =>
    action === null ? null : <div className="rumo-task-error-actions">{action}</div>;

  const meta = metaOf(first, now);
  const action = actionOf(first);
  const rest = first.detail === null ? '' : restOfNote(first.detail);
  const expandable = compact || others.length > 0 || rest !== '' || cut;

  return (
    <div className="rumo-task-error" data-phone={phone ? '' : undefined}>
      <div className="rumo-task-error-line">
        <Warning size={ICON} weight="bold" aria-hidden="true" />
        <p ref={sentence} className="rumo-task-error-sentence" role="alert" title={first.sentence}>
          {first.sentence}
        </p>
        {meta === '' || compact ? null : <span className="rumo-task-error-meta">{meta}</span>}
        {first.source === 'run' && onRunsOn !== undefined ? (
          <Button
            className="rumo-task-slim-button"
            size="compact-sm"
            variant="default"
            leftSection={<Shuffle size={ICON} weight="bold" aria-hidden="true" />}
            onClick={onRunsOn}
          >
            Runs on
          </Button>
        ) : null}
        {action}
        {expandable ? (
          <Button
            className="rumo-task-slim-button rumo-task-error-toggle"
            size="compact-sm"
            variant="subtle"
            color="var(--rumo-text-strong)"
            aria-label="Details of the error"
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
          {compact ? (
            <>
              {meta === '' ? null : <p>{meta}</p>}
              {first.detail === null ? <p>{first.sentence}</p> : note(first.detail)}
            </>
          ) : rest !== '' ? (
            note(rest)
          ) : cut ? (
            <p>{first.sentence}</p>
          ) : null}
          {others.map((error) => (
            <div key={error.source} className="rumo-task-error-other">
              {metaOf(error, now) === '' ? null : <p>{metaOf(error, now)}</p>}
              {error.detail === null ? <p>{error.sentence}</p> : note(error.detail)}
              {below(actionOf(error))}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
