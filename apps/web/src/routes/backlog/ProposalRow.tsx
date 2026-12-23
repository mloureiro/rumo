import { Button } from '@mantine/core';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { FormFailure } from '../../components/FormFailure.js';
import { Play, Robot, X } from '../../components/icons.js';
import type { BoardCard } from '../../tasks/card-model.js';
import './backlog.css';
import { useOpenOnServer } from '../list/row-open.js';
import { RowTitle, ageOf } from './RowTitle.js';

export interface ProposalOrigin {
  readonly id: string;
  readonly title: string;
}

export function ProposalRow(props: {
  readonly card: BoardCard;
  readonly unseen: boolean;
  readonly phone: boolean;
  readonly now: number;
  readonly origin: ProposalOrigin | null;
  readonly where: string | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onStart: () => void;
  readonly onDiscard: () => void;
}): ReactNode {
  const { card, unseen, phone, now, origin, where, busy, error } = props;
  const age = ageOf(card, now, !phone);
  const onOpen = useOpenOnServer(card);
  return (
    <li
      className="rumo-backlog-row"
      data-kind="proposal"
      data-phone={phone ? 'true' : undefined}
      data-unseen={unseen ? 'true' : undefined}
      aria-label={unseen ? `${card.title}, not seen` : card.title}
    >
      <div className="rumo-backlog-grid">
        {phone || !unseen ? null : <span className="rumo-backlog-dot" aria-hidden="true" />}
        <div className="rumo-backlog-main">
          <RowTitle card={card} unseen={unseen} dot={phone && unseen} badgeFirst={!phone} />
          <div className="rumo-backlog-origin">
            <Robot size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            {origin === null ? (
              <span>Proposed by an agent</span>
            ) : (
              <>
                <span>Agent of</span>
                <Link to={`/tasks/${origin.id}`} className="rumo-backlog-parent" onClick={onOpen}>
                  {origin.title}
                </Link>
              </>
            )}
            {where === null ? null : <span>· {where}</span>}
            {age === '' ? null : <span>· {age}</span>}
          </div>
        </div>
        <div className="rumo-backlog-actions">
          <Button
            variant="subtle"
            color="var(--rumo-danger)"
            leftSection={<X size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            data-action="discard"
            disabled={busy}
            onClick={props.onDiscard}
          >
            Discard
          </Button>
          <Button
            variant="default"
            leftSection={<Play size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            data-action="start"
            disabled={busy}
            onClick={props.onStart}
          >
            Start
          </Button>
        </div>
      </div>
      <FormFailure reason={error} />
    </li>
  );
}
