import { Button } from '@mantine/core';
import type { ReactNode } from 'react';

import {
  ArrowCounterClockwise,
  CaretDown,
  CaretUp,
  ChatCircle,
  Circle,
  Play,
  X,
} from '../../components/icons.js';
import { TakeBack } from '../../components/index.js';
import { UNREADABLE_TITLE, type BoardCard } from '../../tasks/card-model.js';
import { canTakeBack } from '../task/action-model.js';
import type { ListKey } from './list-filter.js';
import './list.css';
import type { ListCommands } from './use-list-commands.js';

const PROMPT_UNREADABLE = 'The prompt cannot be read here.';
const ICON = 'var(--rumo-icon-md)';

export interface AnswerToggle {
  readonly open: boolean;
  readonly panelId: string;
  readonly toggle: () => void;
}

export function ListRowActions(props: {
  readonly card: BoardCard;
  readonly group: ListKey;
  readonly now: number;
  readonly busy: boolean;
  readonly commands: ListCommands;
  readonly answer: AnswerToggle;
}): ReactNode {
  const { card, group, now, busy, commands, answer } = props;
  if (group === 'needs-me') {
    return (
      <div className="rumo-list-actions">
        <Button
          variant="default"
          leftSection={<ChatCircle size={ICON} weight="bold" aria-hidden="true" />}
          data-action="answer"
          aria-expanded={answer.open}
          {...(answer.open ? { 'aria-controls': answer.panelId } : {})}
          rightSection={
            answer.open ? (
              <CaretUp size={ICON} weight="bold" aria-hidden="true" />
            ) : (
              <CaretDown size={ICON} weight="bold" aria-hidden="true" />
            )
          }
          onClick={answer.toggle}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !answer.open || event.nativeEvent.isComposing) return;
            event.preventDefault();
            answer.toggle();
          }}
        >
          {card.task.openQuestion ? 'Answer' : 'Reply'}
        </Button>
      </div>
    );
  }
  if (group === 'proposals') {
    return (
      <div className="rumo-list-actions">
        <Button
          variant="subtle"
          color="var(--rumo-danger)"
          leftSection={<X size={ICON} weight="bold" aria-hidden="true" />}
          data-action="discard"
          disabled={busy}
          onClick={() => commands.discard(card)}
        >
          Discard
        </Button>
        <Button
          variant="default"
          leftSection={<Play size={ICON} weight="bold" aria-hidden="true" />}
          data-action="start"
          aria-disabled={busy || undefined}
          {...(busy ? { 'data-disabled': true } : {})}
          onClick={() => {
            if (!busy) commands.openStart(card);
          }}
        >
          Start
        </Button>
      </div>
    );
  }
  if (group === 'backlog') {
    const unreadable = card.title === UNREADABLE_TITLE;
    return (
      <div className="rumo-list-actions">
        {unreadable ? <span className="rumo-list-why">{PROMPT_UNREADABLE}</span> : null}
        <Button
          variant="default"
          leftSection={<Circle size={ICON} weight="bold" aria-hidden="true" />}
          data-action="move"
          disabled={busy || unreadable}
          onClick={() => commands.moveToTodo(card)}
        >
          Move to Todo
        </Button>
      </div>
    );
  }
  if (group === 'running' && canTakeBack(card.task, now)) {
    return (
      <div className="rumo-list-actions">
        <TakeBack
          machine={card.task.machine}
          serverId={card.serverId}
          disabled={busy}
          onConfirm={() => commands.takeBack(card)}
        />
      </div>
    );
  }
  if (group === 'closed') {
    return (
      <div className="rumo-list-actions">
        <Button
          variant="default"
          leftSection={<ArrowCounterClockwise size={ICON} weight="bold" aria-hidden="true" />}
          data-action="reopen"
          disabled={busy}
          onClick={() => commands.reopen(card)}
        >
          Reopen
        </Button>
      </div>
    );
  }
  return null;
}
