import { Button } from '@mantine/core';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { ArrowUUpLeft, Check, WarningCircle } from '../../components/icons.js';
import { useListOrigin } from '../../tasks/task-origin.js';
import './list.css';

export function ListNotice(props: {
  readonly title: string;
  readonly text: string;
  readonly error: string | null;
  readonly busy: boolean;
  readonly onUndo?: () => void;
  readonly href?: string;
  readonly onOpen?: () => void;
}): ReactNode {
  const { title, text, error, busy, onUndo, href, onOpen } = props;
  const origin = useListOrigin();
  const Glyph = error === null ? Check : WarningCircle;
  return (
    <li
      className="rumo-list-notice"
      data-kind="notice"
      data-failed={error === null ? undefined : 'true'}
    >
      <div className="rumo-list-notice-body" role={error === null ? 'status' : 'alert'}>
        <Glyph
          className="rumo-list-notice-icon"
          size="var(--rumo-icon-md)"
          weight="bold"
          aria-hidden="true"
        />
        <span className="rumo-list-notice-text">
          {error ?? (
            <>
              {href === undefined ? (
                <span className="rumo-list-notice-title">{title}</span>
              ) : (
                <Link className="rumo-list-notice-title" to={href} state={origin} onClick={onOpen}>
                  {title}
                </Link>
              )}{' '}
              <span className="rumo-list-notice-rest">{text}</span>
            </>
          )}
        </span>
      </div>
      {onUndo === undefined ? null : (
        <Button
          variant="subtle"
          color="currentColor"
          leftSection={<ArrowUUpLeft size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          data-action="undo"
          data-list-undo
          disabled={busy}
          onClick={onUndo}
        >
          Undo
        </Button>
      )}
    </li>
  );
}
