import { Button } from '@mantine/core';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, useLocation } from 'react-router';

import {
  SaveMark,
  StatusBadge,
  useFailure,
  usePhone,
  type SaveMarks,
} from '../../components/index.js';
import { ArrowLeft, Question, Robot, Sparkle } from '../../components/icons.js';
import { IconPicker } from '../../new-task/IconPicker.js';
import { useRecentIcons } from '../../pages/index.js';
import { backTarget } from '../../tasks/task-origin.js';
import '../../new-task/new-task.css';
import type { TaskActions } from './task-data.js';
import { TaskMenu, type TaskMenuItems } from './TaskMenu.js';
import type { TaskView } from './task-model.js';

function RenameForm(props: {
  readonly title: string;
  readonly onSave: (title: string) => Promise<string | null>;
  readonly onDone: () => void;
  readonly onCancel: () => void;
}): ReactNode {
  const [value, setValue] = useState(props.title);
  const { failure, report, clear } = useFailure();
  const [busy, setBusy] = useState(false);
  const errorId = useId();
  const trimmed = value.trim();
  return (
    <form
      className="rumo-task-rename"
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed === '' || busy) return;
        setBusy(true);
        clear();
        void props.onSave(trimmed).then((reason) => {
          setBusy(false);
          if (reason === null) props.onDone();
          else report(reason);
        });
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') props.onCancel();
      }}
    >
      <label className="rumo-task-rename-field">
        <span className="rumo-task-hidden">Title</span>
        <input
          className="rumo-task-input"
          value={value}
          aria-invalid={failure === null ? undefined : true}
          aria-describedby={failure === null ? undefined : errorId}
          onChange={(event) => {
            setValue(event.currentTarget.value);
            clear();
          }}
          autoFocus
        />
      </label>
      <div className="rumo-task-rename-actions">
        <Button type="button" variant="subtle" color="var(--rumo-text)" onClick={props.onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={trimmed === ''} aria-disabled={busy || undefined}>
          Save title
        </Button>
      </div>
      {failure === null ? null : (
        <p id={errorId} className="rumo-task-rename-error">
          {failure.sentence}
        </p>
      )}
    </form>
  );
}

export function TaskTop(props: {
  readonly view: TaskView;
  readonly actions: TaskActions;
  readonly marks: SaveMarks;
  readonly titleRef: RefObject<HTMLHeadingElement | null>;
  readonly tabs: ReactNode;
  readonly menu: Omit<TaskMenuItems, 'onRename'>;
  readonly busy: boolean;
}): ReactNode {
  const { view, actions, marks, titleRef, tabs, menu, busy } = props;
  const { task } = view;
  const [renaming, setRenaming] = useState(false);
  const renamed = useRef(false);
  const recentIcons = useRecentIcons();
  const back = backTarget(useLocation().state);
  const phone = usePhone();
  useEffect(() => {
    if (renaming || !renamed.current) return;
    renamed.current = false;
    titleRef.current?.focus();
  }, [renaming, titleRef]);
  const endRename = (): void => {
    renamed.current = true;
    setRenaming(false);
  };

  return (
    <header className="rumo-task-top" data-renaming={renaming ? '' : undefined}>
      {phone ? null : (
        <Link
          to={back.to}
          className="rumo-task-icon-button rumo-task-back"
          aria-label={`Back to ${back.name}`}
        >
          <ArrowLeft size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
        </Link>
      )}
      <IconPicker
        value={view.icon ?? ''}
        recent={recentIcons.icons}
        onChange={(icon) => {
          recentIcons.record(icon);
          void marks.apply('icon', () => actions.setIcon(icon));
        }}
      />
      {renaming ? (
        <RenameForm
          title={view.title}
          onSave={actions.rename}
          onDone={endRename}
          onCancel={endRename}
        />
      ) : (
        <h1 className="rumo-task-title" ref={titleRef} tabIndex={-1}>
          <button
            type="button"
            className="rumo-task-title-button"
            title={view.title}
            onClick={() => setRenaming(true)}
          >
            {view.title}
          </button>
        </h1>
      )}
      <StatusBadge
        className="rumo-task-state"
        status={task.closed ? 'closed' : task.status}
        role="status"
        aria-label="Task status"
      />
      <SaveMark marks={marks} name="icon" />
      {task.openQuestion ? (
        <span className="rumo-task-badge rumo-task-tag" title="Question">
          <Question size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          <span>Question</span>
        </span>
      ) : null}
      {task.proposed ? (
        <span className="rumo-task-badge rumo-task-tag" title="Proposed by an agent">
          <Sparkle size="var(--rumo-icon-sm)" weight="fill" aria-hidden="true" />
          <span>Proposed</span>
        </span>
      ) : null}
      {task.createdBy === 'agent' && !task.proposed ? (
        <span className="rumo-task-badge rumo-task-tag" title="Started by agent">
          <Robot size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          <span>Started by agent</span>
        </span>
      ) : null}
      {tabs}
      <TaskMenu items={{ ...menu, onRename: () => setRenaming(true) }} busy={busy} />
    </header>
  );
}
