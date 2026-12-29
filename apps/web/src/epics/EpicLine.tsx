import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { STATUS_LOOKS } from '../components/badge-maps.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { FormFailure } from '../components/FormFailure.js';
import { IconGlyph } from '../components/IconGlyph.js';
import { Trash } from '../components/icons.js';
import { useLayoutTier } from '../components/layout-tier.js';
import { LookBadge } from '../components/LookBadge.js';
import { failureSentence } from '../components/request-failure.js';
import { SilentReason } from '../components/SilentReason.js';
import { useFailure } from '../components/use-failure.js';
import { useSilentReason } from '../components/use-silent-reason.js';
import { focusScopePill } from '../scope/focus-scope-pill.js';
import { useServers } from '../servers/index.js';
import { epicFilterStore } from '../storage/index.js';
import { useClosedCards } from '../tasks/closed-cards.js';
import { useTaskList } from '../tasks/task-list.js';
import { dayText, parseTime } from '../time/format.js';
import { useEpicFilter } from './epic-filter.js';
import './epic-line.css';
import { rootOf } from './epic-root.js';
import { EpicLineActions } from './EpicLineActions.js';
import { EpicNameField } from './EpicNameField.js';
import type { EpicEntry } from './fetch-epics.js';
import { useEpics, type EpicActions, type EpicChanges } from './use-epics.js';

type Doing = 'name' | 'icon' | 'close' | 'reopen' | 'delete';

const FAILURES: Readonly<Record<Doing, string>> = {
  name: 'The epic could not be renamed.',
  icon: 'The icon could not be changed.',
  close: 'The epic could not be closed.',
  reopen: 'The epic could not be reopened.',
  delete: 'The epic could not be deleted.',
};

function ClosedNote(props: {
  readonly epicId: string;
  readonly closedAt: string | null;
  readonly dated: boolean;
}): ReactNode {
  const { tasks } = useTaskList();
  const at = parseTime(props.closedAt);
  const open = tasks.data?.filter((card) => card.task.epicId === props.epicId).length;
  const count = open === 0 ? 'no open tasks' : `${open} open`;
  return (
    <span className="rumo-epic-closed">
      <LookBadge look={STATUS_LOOKS.closed} />
      {props.dated && at !== null ? (
        <span className="rumo-epic-when">
          {dayText(at)}
          {open === undefined ? '' : ` · ${count}`}
        </span>
      ) : null}
    </span>
  );
}

function RootLink(props: { readonly epicId: string }): ReactNode {
  const { tasks } = useTaskList();
  const open = tasks.data;
  const ofOpen = open === undefined ? null : rootOf(open, props.epicId);
  const closed = useClosedCards(open === undefined || ofOpen !== null ? 'never' : 'counted');
  if (open === undefined) return null;
  const root =
    ofOpen ??
    (closed.cards === undefined ? null : rootOf([...closed.cards, ...open], props.epicId, true));
  if (root === null) return null;
  return (
    <p className="rumo-epic-root">
      <span className="rumo-epic-root-label">Root task</span>
      <Link className="rumo-epic-root-link" to={`/tasks/${root.task.id}`} title={root.title}>
        {root.icon === null ? null : (
          <span aria-hidden="true">
            <IconGlyph value={root.icon} fallback={null} />
          </span>
        )}
        <span className="rumo-epic-root-title">{root.title}</span>
      </Link>
    </p>
  );
}

function Line(props: { readonly epic: EpicEntry; readonly actions: EpicActions }): ReactNode {
  const { epic, actions } = props;
  const { choose } = useEpicFilter();
  const serverId = useServers().active?.id ?? null;
  const section = useRef<HTMLElement>(null);
  const tier = useLayoutTier();
  const phone = tier === 'phone';
  const [renaming, setRenaming] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<Doing | null>(null);
  const { failure: reported, report, clear } = useFailure<Doing>();
  const failed = reported?.key ?? null;
  const silent = useSilentReason('Delete epic');
  const saveSilent = useSilentReason('Save');
  const saveSilentId = useId();

  const run = async (doing: Doing, call: () => Promise<void>): Promise<boolean> => {
    setBusy(doing);
    clear();
    try {
      await call();
      return true;
    } catch (cause) {
      report(failureSentence(FAILURES[doing], cause), doing);
      return false;
    } finally {
      setBusy((held) => (held === doing ? null : held));
    }
  };

  const renameButton = useRef<HTMLButtonElement>(null);
  const toggleButton = useRef<HTMLButtonElement>(null);
  const wasRenaming = useRef(false);
  useEffect(() => {
    if (wasRenaming.current && !renaming) renameButton.current?.focus();
    wasRenaming.current = renaming;
  }, [renaming]);

  const toggling = busy === 'close' || busy === 'reopen';
  const wasToggling = useRef(false);
  useEffect(() => {
    const returned = wasToggling.current && !toggling;
    wasToggling.current = toggling;
    if (returned && document.activeElement === document.body) toggleButton.current?.focus();
  }, [toggling]);

  const stopRenaming = (): void => {
    clear();
    setRenaming(false);
  };
  const save = async (changes: EpicChanges): Promise<void> => {
    const done = await run(changes.name === undefined ? 'icon' : 'name', () =>
      actions.update(epic.id, changes),
    );
    if (done) setRenaming(false);
  };
  const toggle = (): void => {
    void run(epic.closed ? 'reopen' : 'close', () =>
      epic.closed ? actions.reopen(epic.id) : actions.close(epic.id),
    );
  };
  const remove = async (): Promise<void> => {
    const done = await run('delete', () => actions.remove(epic.id));
    if (!done) return;
    setConfirming(false);
    const chosen = serverId === null ? null : epicFilterStore(serverId).read();
    if (chosen !== null && chosen.epicId !== epic.id) return;
    if (section.current !== null || document.activeElement === document.body) focusScopePill();
    choose(null);
  };

  return (
    <section
      ref={section}
      className="rumo-epic-line"
      aria-label="Chosen epic"
      data-tier={tier}
      data-editing={renaming || undefined}
    >
      {renaming ? (
        <EpicNameField
          epic={epic}
          saving={busy === 'name' || busy === 'icon'}
          silent={saveSilent !== null}
          describedBy={saveSilent === null ? undefined : saveSilentId}
          onSave={save}
          onCancel={stopRenaming}
        />
      ) : (
        <div className="rumo-epic-row">
          {epic.closed ? (
            <ClosedNote epicId={epic.id} closedAt={epic.closedAt} dated={!phone} />
          ) : null}
          <RootLink epicId={epic.id} />
          <EpicLineActions
            closed={epic.closed}
            phone={phone}
            toggling={toggling}
            renameRef={renameButton}
            toggleRef={toggleButton}
            onRename={() => {
              clear();
              setRenaming(true);
            }}
            onDelete={() => {
              clear();
              setConfirming(true);
            }}
            onToggle={toggle}
          />
        </div>
      )}
      <FormFailure reason={failed === 'delete' ? null : (reported?.sentence ?? null)} />
      <SilentReason id={saveSilentId} reason={renaming ? saveSilent : null} />
      <ConfirmDialog
        opened={confirming}
        title="Delete epic"
        onClose={() => setConfirming(false)}
        confirmLabel="Delete epic"
        confirmIcon={<Trash size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
        onConfirm={() => void remove()}
        busy={busy === 'delete'}
        blocked={silent}
        {...(failed === 'delete' && reported !== null ? { error: reported.sentence } : {})}
      >
        {`${epic.label} is removed. Its tasks stay where they are and leave the epic.`}
      </ConfirmDialog>
    </section>
  );
}

export function EpicLine(): ReactNode {
  const data = useEpics();
  const { epicId } = useEpicFilter();
  const epic = data?.epics?.find((entry) => entry.id === epicId);
  if (data === null || epic === undefined) return null;
  return <Line key={epic.id} epic={epic} actions={data.actions} />;
}
