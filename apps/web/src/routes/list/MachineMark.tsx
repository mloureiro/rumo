import type { ReactNode } from 'react';

import { Desktop } from '../../components/icons.js';
import { awayWord, isPinned, type OfflineMachine } from '../../components/machines/index.js';
import type { BoardCard } from '../../tasks/card-model.js';
import { offlineSentence } from '../board/card-reason.js';
import { CardReasonLine } from '../board/CardReason.js';
import './list.css';

export function MachineMark(props: {
  readonly card: BoardCard;
  readonly offline: OfflineMachine | null;
  readonly now: number;
}): ReactNode {
  const { card, offline, now } = props;
  const { task } = card;
  const running = task.status === 'running';
  if (task.machine === null || !(running || isPinned(task))) return null;
  if (offline !== null) {
    const sentence = offlineSentence(task.machine, offline, now);
    return (
      <CardReasonLine
        reason={{
          kind: 'offline',
          tone: 'warning',
          icon: awayWord(offline.stopped),
          text: task.machine,
          title: sentence,
        }}
        twoLines={false}
        offlineNote={sentence}
        pulsing={false}
      />
    );
  }
  const name = running && task.lane !== null ? `${task.machine} · ${task.lane}` : task.machine;
  return (
    <span className="rumo-list-machine" title={running ? undefined : `Pinned to ${task.machine}`}>
      {running ? null : <Desktop size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />}
      <span>{name}</span>
    </span>
  );
}
