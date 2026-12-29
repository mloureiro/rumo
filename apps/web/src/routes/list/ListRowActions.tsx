import { ActionIcon, Button } from '@mantine/core';
import type { ReactNode } from 'react';

import { ArrowCounterClockwise, CaretDown, CaretUp, Circle, X } from '../../components/icons.js';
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
    const name = card.task.openQuestion ? 'Answer' : 'Reply';
    const Caret = answer.open ? CaretUp : CaretDown;
    return (
      <div className="rumo-list-actions">
        <ActionIcon
          variant="subtle"
          color="var(--rumo-text-muted)"
          size="var(--rumo-control-h)"
          aria-label={name}
          title={name}
          data-action="answer"
          aria-expanded={answer.open}
          {...(answer.open ? { 'aria-controls': answer.panelId } : {})}
          onClick={answer.toggle}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !answer.open || event.nativeEvent.isComposing) return;
            event.preventDefault();
            answer.toggle();
          }}
        >
          <Caret size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
        </ActionIcon>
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
      <div className="rumo-list-actions" data-stacked={unreadable ? 'true' : undefined}>
        <Button
          variant="default"
          leftSection={<Circle size={ICON} weight="bold" aria-hidden="true" />}
          data-action="move"
          disabled={busy || unreadable}
          onClick={() => commands.moveToTodo(card)}
        >
          Move to Todo
        </Button>
        {unreadable ? <span className="rumo-list-why">{PROMPT_UNREADABLE}</span> : null}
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
