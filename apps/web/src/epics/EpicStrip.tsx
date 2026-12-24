import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { STATUS_LOOKS } from '../components/badge-maps.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { FormFailure } from '../components/FormFailure.js';
import { failureSentence } from '../components/request-failure.js';
import { useFailure } from '../components/use-failure.js';
import { Archive, HourglassSimple, PencilSimple, Stack, Trash } from '../components/icons.js';
import { useLayoutTier } from '../components/layout-tier.js';
import { LookBadge } from '../components/LookBadge.js';
import { IconPicker } from '../new-task/IconPicker.js';
import { useRecentIcons } from '../pages/index.js';
import '../new-task/new-task.css';
import { useTaskList } from '../tasks/task-list.js';
import { countBlocked, countByStatus } from './epic-counts.js';
import { useEpicFilter } from './epic-filter.js';
import { EpicNameField } from './EpicNameField.js';
import './epic-strip.css';
import type { EpicEntry } from './fetch-epics.js';
import { StripActions, type Doing } from './EpicStripActions.js';
import { IconSheet, RenameSheet } from './EpicStripSheets.js';
import { useEpics, type EpicActions } from './use-epics.js';

const ICON = 'var(--rumo-icon-md)';

const FAILURES: Readonly<Record<Doing, string>> = {
  name: 'The epic could not be renamed.',
  icon: 'The icon could not be changed.',
  close: 'The epic could not be closed.',
  reopen: 'The epic could not be reopened.',
  delete: 'The epic could not be deleted.',
};

function ClosedMark(): ReactNode {
  return (
    <span className="rumo-epic-closed-mark" role="img" aria-label="Closed">
      <Archive size={ICON} weight="bold" aria-hidden="true" />
    </span>
  );
}

function Counts(props: { readonly epicId: string; readonly named: boolean }): ReactNode {
  const { tasks } = useTaskList();
  if (tasks.data === undefined) return <div className="rumo-epic-counts" aria-busy="true" />;
  const counts = countByStatus(tasks.data, props.epicId);
  if (counts.size === 0) return null;
  const blocked = countBlocked(tasks.data, props.epicId);
  return (
    <ul className="rumo-epic-counts" aria-label="Tasks by status">
      {[...counts].map(([status, count]) => {
        const look = STATUS_LOOKS[status];
        const Glyph = look.icon;
        const body = (
          <>
            <Glyph size={ICON} weight={look.weight} aria-hidden="true" />
            {props.named ? (
              <span>{look.label}</span>
            ) : (
              <span className="rumo-epic-sr">{look.label}</span>
            )}
            <span className="rumo-epic-number">{count}</span>
          </>
        );
        return (
          <li key={status} className="rumo-epic-count" data-status={status}>
            {status === 'backlog' ? (
              <Link className="rumo-epic-count-body" to="/list?status=proposals%2Cbacklog">
                {body}
              </Link>
            ) : (
              <span className="rumo-epic-count-body">{body}</span>
            )}
          </li>
        );
      })}
      {blocked === 0 ? null : (
        <li className="rumo-epic-count" data-kind="blocked">
          <span className="rumo-epic-count-body">
            <HourglassSimple size={ICON} weight="bold" aria-hidden="true" />
            {props.named ? <span>Blocked</span> : <span className="rumo-epic-sr">Blocked</span>}
            <span className="rumo-epic-number">{blocked}</span>
          </span>
        </li>
      )}
    </ul>
  );
}

function Strip(props: { readonly epic: EpicEntry; readonly actions: EpicActions }): ReactNode {
  const { epic, actions } = props;
  const { choose } = useEpicFilter();
  const tier = useLayoutTier();
  const phone = tier === 'phone';
  const recentIcons = useRecentIcons();
  const [renaming, setRenaming] = useState(false);
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<Doing | null>(null);
  const { failure: reported, report, clear } = useFailure<Doing>();
  const failed = reported?.key ?? null;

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
      setBusy(null);
    }
  };

  const renameButton = useRef<HTMLButtonElement>(null);
  const focusBack = useRef(false);
  useEffect(() => {
    if (renaming || !focusBack.current) return;
    focusBack.current = false;
    renameButton.current?.focus();
  }, [renaming]);

  const stopRenaming = (byKey: boolean): void => {
    focusBack.current = byKey && !phone;
    setRenaming(false);
  };
  const rename = async (name: string, byKey: boolean): Promise<boolean> => {
    const done = await run('name', () => actions.rename(epic.id, name));
    if (done) stopRenaming(byKey);
    return done;
  };
  const setIcon = async (icon: string | null): Promise<void> => {
    setPicking(false);
    if (icon !== null) recentIcons.record(icon);
    await run('icon', () => actions.setIcon(epic.id, icon));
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
    choose(null);
  };

  const failure = failed === null || failed === 'delete' ? null : (reported?.sentence ?? null);
  const sheetFailure = phone && renaming && failed === 'name' ? failure : null;
  const lineFailure = sheetFailure === null ? failure : null;
  const lineEdge = failed === 'close' || failed === 'reopen' ? 'end' : 'start';

  const moreButton = useRef<HTMLButtonElement>(null);
  const toggleButton = useRef<HTMLButtonElement>(null);
  const sheetOpen = renaming || picking;
  const sheetWasOpen = useRef(false);
  useEffect(() => {
    if (phone && sheetWasOpen.current && !sheetOpen) moreButton.current?.focus();
    sheetWasOpen.current = sheetOpen;
  }, [phone, sheetOpen]);

  const settled = busy === null && !(phone && confirming);
  const wasSettled = useRef(true);
  useEffect(() => {
    const returned = settled && !wasSettled.current;
    wasSettled.current = settled;
    if (!returned || document.activeElement !== document.body) return;
    (phone ? moreButton : toggleButton).current?.focus();
  }, [phone, settled]);

  return (
    <section
      className="rumo-epic-strip"
      aria-label="Epic summary"
      data-tier={tier}
      data-line={lineFailure === null ? undefined : lineEdge}
    >
      <div className="rumo-epic-row">
        {phone ? null : (
          <div className="rumo-epic-head">
            <IconPicker
              value={epic.icon ?? ''}
              name={epic.label}
              recent={recentIcons.icons}
              empty={<Stack size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />}
              onChange={(icon) => void setIcon(icon === '' ? null : icon)}
            />
            {renaming ? (
              <EpicNameField
                name={epic.label}
                commitOnBlur
                onCommit={rename}
                onCancel={stopRenaming}
              />
            ) : (
              <>
                <h2 className="rumo-epic-name">{epic.label}</h2>
                <button
                  ref={renameButton}
                  type="button"
                  className="rumo-epic-icon-button"
                  aria-label="Rename epic"
                  onClick={() => setRenaming(true)}
                >
                  <PencilSimple size={ICON} weight="bold" aria-hidden="true" />
                </button>
              </>
            )}
            {epic.closed && !renaming ? (
              tier === 'desktop' ? (
                <LookBadge look={STATUS_LOOKS.closed} />
              ) : (
                <ClosedMark />
              )
            ) : null}
          </div>
        )}
        {phone && epic.closed ? <ClosedMark /> : null}
        <Counts epicId={epic.id} named={tier === 'desktop'} />
        <StripActions
          epic={epic}
          phone={phone}
          moreRef={moreButton}
          toggleRef={toggleButton}
          busy={busy}
          onRename={() => setRenaming(true)}
          onIcon={() => setPicking(true)}
          onDelete={() => {
            clear();
            setConfirming(true);
          }}
          onToggle={toggle}
        />
      </div>
      <FormFailure reason={lineFailure} />
      {phone ? (
        <>
          <RenameSheet
            opened={renaming}
            epic={epic}
            failure={sheetFailure}
            onClose={() => stopRenaming(false)}
            onCommit={rename}
          />
          <IconSheet
            opened={picking}
            value={epic.icon ?? ''}
            recent={recentIcons.icons}
            onClose={() => setPicking(false)}
            onPick={(icon) => void setIcon(icon)}
          />
        </>
      ) : null}
      <ConfirmDialog
        opened={confirming}
        title="Delete epic"
        onClose={() => setConfirming(false)}
        confirmLabel="Delete epic"
        confirmIcon={<Trash size={ICON} weight="bold" aria-hidden="true" />}
        onConfirm={() => void remove()}
        busy={busy === 'delete'}
        {...(failed === 'delete' && reported !== null ? { error: reported.sentence } : {})}
      >
        {`${epic.label} is removed. Its tasks stay where they are and leave the epic.`}
      </ConfirmDialog>
    </section>
  );
}

export function EpicStrip(): ReactNode {
  const data = useEpics();
  const { epicId } = useEpicFilter();
  const epic = data?.epics?.find((entry) => entry.id === epicId);
  if (data === null || epic === undefined) return null;
  return <Strip epic={epic} actions={data.actions} />;
}
