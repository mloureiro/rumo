import { Anchor, Button } from '@mantine/core';
import { useId, useState, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router';

import {
  DetailPill,
  SaveMark,
  StatusBadge,
  useFailure,
  type SaveMarks,
} from '../../components/index.js';
import {
  ArrowDown,
  ArrowUp,
  CaretLeft,
  Equals,
  Flame,
  GitFork,
  NotePencil,
  PencilSimple,
  Question,
  Robot,
  Scroll,
} from '../../components/icons.js';
import { IconPicker } from '../../new-task/IconPicker.js';
import { useRecentIcons } from '../../pages/index.js';
import '../../new-task/new-task.css';
import { agoText, parseTime } from '../../time/format.js';
import { priorityOptions, isPriority } from './details-model.js';
import type { TaskActions } from './task-data.js';
import { TaskMenu } from './TaskMenu.js';
import type { TaskView } from './task-model.js';
import { WaitsLine } from './WaitsLine.js';

const CREATOR_LABELS = { user: 'you', agent: 'an agent', intake: 'intake' } as const;
const PRIORITY_ICONS = {
  urgent: Flame,
  high: ArrowUp,
  normal: Equals,
  low: ArrowDown,
} as const;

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
    >
      <label className="rumo-task-rename-field">
        <span>Title</span>
        <input
          className="rumo-task-input"
          value={value}
          aria-invalid={failure === null ? undefined : true}
          aria-describedby={failure === null ? undefined : errorId}
          onChange={(event) => {
            setValue(event.currentTarget.value);
            clear();
          }}
          data-autofocus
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

export function TaskHeader(props: {
  readonly view: TaskView;
  readonly projectName: string | null;
  readonly actions: TaskActions;
  readonly marks: SaveMarks;
  readonly now: number;
  readonly compact: boolean;
  readonly onTranscript: (() => void) | null;
  readonly onEditPrompt: (() => void) | null;
  readonly onFork: (() => void) | null;
  readonly startFailure: string | null;
  readonly onStartAnyway: () => Promise<void> | void;
  readonly titleRef: RefObject<HTMLHeadingElement | null>;
}): ReactNode {
  const {
    view,
    titleRef,
    projectName,
    actions,
    marks,
    now,
    compact,
    onTranscript,
    onEditPrompt,
    onFork,
    startFailure,
    onStartAnyway,
  } = props;
  const { task } = view;
  const [renaming, setRenaming] = useState(false);
  const recentIcons = useRecentIcons();
  const created = parseTime(task.createdAt);
  const ago = created === null ? null : agoText(created, now);
  const byline = compact
    ? [projectName, ago].filter((part): part is string => part !== null).join(', ')
    : `Created by ${CREATOR_LABELS[task.createdBy]}${ago === null ? '' : `, ${ago}`}`;

  return (
    <header className="rumo-task-header">
      {compact ? (
        <div className="rumo-task-back">
          <Link to="/" className="rumo-task-back-link">
            <CaretLeft size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
            Board
          </Link>
          <TaskMenu
            items={{
              onTranscript,
              onRename: () => setRenaming(true),
              onEditPrompt,
              onFork,
            }}
          />
        </div>
      ) : (
        <nav aria-label="Breadcrumb" className="rumo-task-crumbs">
          <Link to="/">Board</Link>
          {projectName === null ? null : (
            <>
              <span aria-hidden="true">/</span>
              <span>{projectName}</span>
            </>
          )}
        </nav>
      )}
      {renaming ? (
        <RenameForm
          title={view.title}
          onSave={actions.rename}
          onDone={() => setRenaming(false)}
          onCancel={() => setRenaming(false)}
        />
      ) : (
        <div className="rumo-task-title-row">
          <IconPicker
            value={view.icon ?? ''}
            recent={recentIcons.icons}
            onChange={(icon) => {
              recentIcons.record(icon);
              void marks.apply('icon', () => actions.setIcon(icon));
            }}
          />
          <div className="rumo-task-title-text">
            <h1 className="rumo-task-title" ref={titleRef} tabIndex={-1}>
              {view.title}
            </h1>
            {compact ? null : (
              <button
                type="button"
                className="rumo-task-icon-button"
                aria-label="Rename"
                onClick={() => setRenaming(true)}
              >
                <PencilSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
              </button>
            )}
          </div>
          {compact ? null : (
            <>
              <div className="rumo-task-title-end">
                {onFork === null ? null : (
                  <Button
                    variant="default"
                    leftSection={
                      <GitFork size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                    }
                    onClick={onFork}
                  >
                    Fork
                  </Button>
                )}
                {onEditPrompt === null ? null : (
                  <Button
                    variant="default"
                    leftSection={
                      <NotePencil size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                    }
                    onClick={onEditPrompt}
                  >
                    Edit prompt
                  </Button>
                )}
                {onTranscript === null ? null : (
                  <Button
                    variant="default"
                    leftSection={
                      <Scroll size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                    }
                    onClick={onTranscript}
                  >
                    Transcript
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      )}
      <div className="rumo-task-meta">
        <StatusBadge status={task.status} role="status" aria-label="Task status" />
        <DetailPill
          label="Priority"
          value={task.priority}
          options={priorityOptions()}
          saving={marks.saving === 'priority'}
          icon={(value) => {
            const Glyph = isPriority(value) ? PRIORITY_ICONS[value] : Equals;
            return (
              <Glyph
                size="var(--rumo-icon-md)"
                weight={value === 'urgent' ? 'fill' : 'bold'}
                data-priority={value}
                aria-hidden="true"
              />
            );
          }}
          tone={(value) => (value === 'urgent' || value === 'high' ? value : undefined)}
          onPick={(value) => {
            if (isPriority(value)) void marks.apply('priority', () => actions.setPriority(value));
          }}
        />
        <SaveMark marks={marks} name="priority" />
        <SaveMark marks={marks} name="icon" />
        {task.openQuestion ? (
          <span className="rumo-task-badge">
            <Question size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            Question
          </span>
        ) : null}
        {task.createdBy === 'agent' && !task.proposed ? (
          <span className="rumo-task-badge">
            <Robot size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            Started by agent
          </span>
        ) : null}
        {byline === '' ? null : <span className="rumo-task-byline">{byline}</span>}
      </div>
      {view.parent === null ? null : (
        <p className="rumo-task-related">
          Follow-up of{' '}
          <Anchor inherit component={Link} to={`/tasks/${view.parent.id}`}>
            {view.parent.title}
          </Anchor>
        </p>
      )}
      <WaitsLine
        dependencies={view.dependencies}
        status={task.status}
        failure={startFailure}
        onStartAnyway={onStartAnyway}
      />
      {view.followUps.length === 0 ? null : (
        <p className="rumo-task-related">
          Follow-ups:{' '}
          {view.followUps.map((followUp, index) => (
            <span key={followUp.id}>
              {index === 0 ? '' : ', '}
              <Anchor inherit component={Link} to={`/tasks/${followUp.id}`}>
                {followUp.title}
              </Anchor>
            </span>
          ))}
        </p>
      )}
    </header>
  );
}
