import { Button } from '@mantine/core';
import type { ReactNode } from 'react';

import { ArrowUUpLeft, Check, WarningCircle } from '../../components/icons.js';
import './backlog.css';

export type NoticeKind = 'discarded' | 'moved';

export function BacklogNotice(props: {
  readonly title: string;
  readonly kind: NoticeKind;
  readonly error: string | null;
  readonly busy: boolean;
  readonly onUndo: () => void;
}): ReactNode {
  const { title, kind, error, busy } = props;
  return (
    <li className="rumo-backlog-row" data-kind="notice">
      <div className="rumo-backlog-notice" role={error === null ? 'status' : 'alert'}>
        {error === null ? (
          <Check
            className="rumo-backlog-notice-icon"
            size="var(--rumo-icon-md)"
            weight="bold"
            aria-hidden="true"
          />
        ) : (
          <WarningCircle
            className="rumo-backlog-notice-icon"
            size="var(--rumo-icon-md)"
            weight="bold"
            aria-hidden="true"
          />
        )}
        <span
          className="rumo-backlog-notice-text"
          data-failed={error === null ? undefined : 'true'}
        >
          {error === null ? (
            <>
              <span className="rumo-backlog-notice-title">{title}</span>{' '}
              <span className="rumo-backlog-notice-rest">
                {kind === 'discarded' ? 'discarded. It is in Closed.' : 'moved to Todo.'}
              </span>
            </>
          ) : (
            error
          )}
        </span>
      </div>
      <Button
        variant="subtle"
        leftSection={<ArrowUUpLeft size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        data-action="undo"
        disabled={busy}
        onClick={props.onUndo}
      >
        Undo
      </Button>
    </li>
  );
}
