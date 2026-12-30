import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { Clock, CircleHalf, Sparkle, WifiSlash } from '../../components/icons.js';
import { FormFailure } from '../../components/FormFailure.js';
import { TakeBack } from '../../components/TakeBack.js';
import type { OfflineMachine } from '../../components/machines/index.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import { useListOrigin } from '../../tasks/task-origin.js';
import { offlineSentence } from '../board/card-reason.js';
import { canTakeBack } from '../task/action-model.js';
import './list.css';
import { timeOf } from './list-time.js';
import { SmallIcon } from './SmallIcon.js';

export interface OfflineSignal {
  readonly card: BoardCard;
  readonly offline: OfflineMachine;
}

const ICON = 'var(--rumo-icon-md)';

function TaskLink(props: {
  readonly card: BoardCard;
  readonly onOpen: (card: BoardCard) => void;
}): ReactNode {
  const { card } = props;
  const origin = useListOrigin();
  return (
    <Link to={`/tasks/${card.task.id}`} state={origin} onClick={() => props.onOpen(card)}>
      <SmallIcon icon={card.icon} />
      {card.title}
    </Link>
  );
}

export function ListSignals(props: {
  readonly now: number;
  readonly unseen: number;
  readonly offline: readonly OfflineSignal[];
  readonly silent: readonly BoardCard[];
  readonly busy: ReadonlySet<string>;
  readonly failureOf: (uid: string) => string | null;
  readonly onTakeBack: (card: BoardCard) => void;
  readonly onOpen: (card: BoardCard) => void;
}): ReactNode {
  const { now, unseen, offline, silent, onOpen } = props;
  if (unseen === 0 && offline.length === 0 && silent.length === 0) return null;
  const takeBack = (card: BoardCard): ReactNode => (
    <>
      <TakeBack
        size="compact-sm"
        machine={card.task.machine}
        serverId={card.serverId}
        disabled={props.busy.has(cardUid(card))}
        onConfirm={() => props.onTakeBack(card)}
      />
      <FormFailure reason={props.failureOf(cardUid(card))} />
    </>
  );
  return (
    <ul className="rumo-list-signals" aria-label="Signals">
      {unseen === 0 ? null : (
        <li className="rumo-list-signal">
          <Sparkle size={ICON} weight="fill" aria-hidden="true" />
          <Link to="/list?status=proposals">
            {unseen === 1 ? '1 proposal not seen' : `${unseen} proposals not seen`}
          </Link>
        </li>
      )}
      {offline.map(({ card, offline: machine }) => (
        <li
          key={cardUid(card)}
          className="rumo-list-signal"
          data-signal="offline"
          data-row={machine.running ? cardUid(card) : undefined}
        >
          <WifiSlash size={ICON} weight="bold" aria-hidden="true" />
          <span>
            <TaskLink card={card} onOpen={onOpen} />{' '}
            {offlineSentence(card.task.machine ?? '', machine, now)}
          </span>
          {canTakeBack(card.task, now) ? takeBack(card) : null}
        </li>
      ))}
      {silent.map((card) => (
        <li
          key={cardUid(card)}
          className="rumo-list-signal"
          data-signal="silent"
          data-row={cardUid(card)}
        >
          <Clock size={ICON} weight="bold" aria-hidden="true" />
          <span>
            <TaskLink card={card} onOpen={onOpen} /> {timeOf(card, now)}
          </span>
          {takeBack(card)}
        </li>
      ))}
    </ul>
  );
}

export function RunningNow(props: {
  readonly now: number;
  readonly running: readonly BoardCard[];
  readonly idle: boolean;
  readonly onOpen: (card: BoardCard) => void;
}): ReactNode {
  const { now, running, idle, onOpen } = props;
  if (running.length === 0 && !idle) return null;
  return (
    <ul className="rumo-list-signals" aria-label="Running now">
      {idle ? (
        <li className="rumo-list-signal" data-signal="idle">
          <CircleHalf size={ICON} weight="bold" aria-hidden="true" />
          <span>No agent is running. A task starts here when a worker takes it.</span>
        </li>
      ) : (
        running.map((card) => (
          <li key={cardUid(card)} className="rumo-list-signal">
            <CircleHalf size={ICON} weight="bold" aria-hidden="true" />
            <TaskLink card={card} onOpen={onOpen} />
            <span>{timeOf(card, now)}</span>
          </li>
        ))
      )}
    </ul>
  );
}
