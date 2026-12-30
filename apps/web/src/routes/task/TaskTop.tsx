import { Button } from '@mantine/core';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link, useLocation } from 'react-router';

import {
  PriorityBadge,
  SaveMark,
  SilentReason,
  StatusBadge,
  useCompactShell,
  useFailure,
  usePhone,
  useSilentReason,
  type SaveMarks,
} from '../../components/index.js';
import {
  ArrowLeft,
  Eye,
  LockSimple,
  Pause,
  Question,
  Repeat,
  Robot,
  Sparkle,
} from '../../components/icons.js';
import { IconPicker } from '../../new-task/IconPicker.js';
import { useRecentIcons } from '../../pages/index.js';
import { UNREADABLE_TITLE } from '../../tasks/card-model.js';
import { backTarget } from '../../tasks/task-origin.js';
import { fullDateText } from '../../time/format.js';
import '../../new-task/new-task.css';
import type { TaskActions } from './task-data.js';
import { TaskMenu, type TaskMenuItems } from './TaskMenu.js';
import type { TaskView } from './task-model.js';
import { topTagsOf, topTimeOf, type TopTag, type TopTagKind } from './task-top-model.js';

const TITLE_FROM_SCHEDULE = 'The title comes from its schedule';

const TAG_ICONS: Readonly<Partial<Record<TopTagKind, typeof Eye>>> = {
  question: Question,
  proposed: Sparkle,
  'started-by-agent': Robot,
  watches: Eye,
  repeat: Repeat,
  paused: Pause,
};

function TopTagMark(props: { readonly tag: TopTag }): ReactNode {
  const { kind, label, title } = props.tag;
  const Glyph = TAG_ICONS[kind];
  return (
    <span className="rumo-task-tag" data-kind={kind} title={title}>
      {Glyph === undefined ? null : (
        <Glyph size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      )}
      {label}
    </span>
  );
}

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
  const silent = useSilentReason('Save title');
  const silentId = useId();
  const trimmed = value.trim();
  return (
    <form
      className="rumo-task-rename"
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed === '' || busy || silent !== null) return;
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
        <Button
          type="submit"
          disabled={trimmed === '' || silent !== null}
          aria-disabled={busy || undefined}
          aria-describedby={silent === null ? undefined : silentId}
        >
          Save title
        </Button>
      </div>
      {failure === null ? null : (
        <p id={errorId} className="rumo-task-rename-error">
          {failure.sentence}
        </p>
      )}
      <SilentReason id={silentId} reason={silent} />
    </form>
  );
}

function TitleText(props: { readonly view: TaskView; readonly onRename: () => void }): ReactNode {
  const { view, onRename } = props;
  const unreadable = view.title === UNREADABLE_TITLE;
  const lock = <LockSimple size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />;
  if (view.task.scheduleId !== null) {
    return (
      <span className="rumo-task-title-text" title={TITLE_FROM_SCHEDULE}>
        <span className={unreadable ? 'rumo-task-unreadable' : undefined}>{view.title}</span> {lock}
        <span className="rumo-task-hidden">{TITLE_FROM_SCHEDULE}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      className="rumo-task-title-text rumo-task-title-button"
      title={view.title}
      onClick={onRename}
    >
      {unreadable ? (
        <>
          <span className="rumo-task-unreadable">{view.title}</span> {lock}
        </>
      ) : (
        view.title
      )}
    </button>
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
  readonly now: number;
  readonly halted: boolean;
}): ReactNode {
  const { view, actions, marks, titleRef, tabs, menu, busy, now } = props;
  const { task } = view;
  const [renaming, setRenaming] = useState(false);
  const renamed = useRef(false);
  const recentIcons = useRecentIcons();
  const back = backTarget(useLocation().state);
  const phone = usePhone();
  const compact = useCompactShell();
  const time = props.halted ? null : topTimeOf(view, now);
  useEffect(() => {
    if (renaming || !renamed.current) return;
    renamed.current = false;
    titleRef.current?.focus();
  }, [renaming, titleRef]);
  const endRename = (): void => {
    renamed.current = true;
    setRenaming(false);
  };
  const rename = (): void => setRenaming(true);
  const actionsMenu = (
    <TaskMenu items={{ ...menu, onRename: task.scheduleId === null ? rename : null }} busy={busy} />
  );

  return (
    <header className="rumo-task-top" data-renaming={renaming ? '' : undefined}>
      <div className="rumo-task-bar">
        {compact && !phone ? (
          <Link
            to={back.to}
            className="rumo-task-icon-button rumo-task-back"
            aria-label={`Back to ${back.name}`}
          >
            <ArrowLeft size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
          </Link>
        ) : null}
        <IconPicker
          value={view.icon ?? ''}
          {...(task.icon !== null && view.icon === null
            ? { empty: <LockSimple size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" /> }
            : {})}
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
            <TitleText view={view} onRename={rename} />
          </h1>
        )}
        {compact ? actionsMenu : null}
      </div>
      <div className="rumo-task-state-line">
        <StatusBadge
          className="rumo-task-state"
          status={task.closed ? 'closed' : task.status}
          role="status"
          aria-label="Task status"
        />
        {time === null ? null : (
          <span
            className="rumo-task-since"
            title={time.at === null ? undefined : fullDateText(time.at)}
          >
            {time.dot === undefined ? null : (
              <span className="rumo-live-dot" data-state={time.dot} aria-hidden="true" />
            )}
            {time.text}
          </span>
        )}
        <SaveMark marks={marks} name="icon" />
        {topTagsOf(view).map((tag) => (
          <TopTagMark key={tag.kind} tag={tag} />
        ))}
        <PriorityBadge priority={task.priority} />
      </div>
      {tabs}
      {compact ? null : actionsMenu}
    </header>
  );
}
