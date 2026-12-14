import { ActionIcon, Button, Menu, Modal, SimpleGrid, UnstyledButton } from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router';

import { STATUS_LOOKS } from '../components/badge-maps.js';
import { ConfirmDialog } from '../components/ConfirmDialog.js';
import { ICONS, iconLabel } from '../components/icon-label.js';
import {
  Archive,
  ArrowUUpLeft,
  DotsThree,
  PencilSimple,
  Smiley,
  Stack,
  Trash,
} from '../components/icons.js';
import { DANGER_MENU_ITEM } from '../components/danger-menu-item.js';
import { useLayoutTier } from '../components/layout-tier.js';
import { LookBadge } from '../components/LookBadge.js';
import { IconPicker } from '../new-task/IconPicker.js';
import '../new-task/new-task.css';
import { useTaskList } from '../routes/board/board-data.js';
import { countByStatus } from './epic-counts.js';
import { useEpicFilter } from './epic-filter.js';
import { EpicNameField } from './EpicNameField.js';
import './epic-strip.css';
import type { EpicEntry } from './fetch-epics.js';
import { useEpics, type EpicActions } from './use-epics.js';

const ICON = 'var(--rumo-icon-md)';

type Doing = 'name' | 'icon' | 'close' | 'reopen' | 'delete';

const FAILURES: Readonly<Record<Doing, string>> = {
  name: 'The epic could not be renamed. Try again.',
  icon: 'The icon could not be changed. Try again.',
  close: 'The epic could not be closed. Try again.',
  reopen: 'The epic could not be reopened. Try again.',
  delete: 'The epic could not be deleted. Try again.',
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
              <Link className="rumo-epic-count-body" to="/backlog">
                {body}
              </Link>
            ) : (
              <span className="rumo-epic-count-body">{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function IconSheet(props: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly onPick: (icon: string | null) => void;
}): ReactNode {
  return (
    <Modal opened={props.opened} onClose={props.onClose} title="Change icon" returnFocus={false}>
      <SimpleGrid cols={6} spacing={4}>
        {ICONS.map((icon) => (
          <UnstyledButton
            key={icon}
            className="rumo-icon-tile"
            aria-label={iconLabel(icon)}
            onClick={() => props.onPick(icon)}
            fz="xl"
            ta="center"
            p={4}
          >
            {icon}
          </UnstyledButton>
        ))}
      </SimpleGrid>
      <div className="rumo-epic-sheet-actions">
        <Button variant="subtle" onClick={() => props.onPick(null)}>
          No icon
        </Button>
      </div>
    </Modal>
  );
}

function RenameSheet(props: {
  readonly opened: boolean;
  readonly epic: EpicEntry;
  readonly failure: string | null;
  readonly onClose: () => void;
  readonly onCommit: (name: string, byKey: boolean) => Promise<boolean>;
}): ReactNode {
  return (
    <Modal opened={props.opened} onClose={props.onClose} title="Rename epic" returnFocus={false}>
      {props.opened ? (
        <EpicNameField
          name={props.epic.label}
          commitOnBlur={false}
          onCommit={props.onCommit}
          onCancel={props.onClose}
        />
      ) : null}
      {props.failure === null ? null : (
        <p className="rumo-epic-error" role="alert">
          {props.failure}
        </p>
      )}
    </Modal>
  );
}

function Actions(props: {
  readonly epic: EpicEntry;
  readonly phone: boolean;
  readonly moreRef: RefObject<HTMLButtonElement | null>;
  readonly toggleRef: RefObject<HTMLButtonElement | null>;
  readonly busy: Doing | null;
  readonly onRename: () => void;
  readonly onIcon: () => void;
  readonly onDelete: () => void;
  readonly onToggle: () => void;
}): ReactNode {
  const { epic, phone, busy } = props;
  const toggleLabel = epic.closed ? 'Reopen' : 'Close epic';
  const toggleIcon = epic.closed ? (
    <ArrowUUpLeft size={ICON} weight="bold" aria-hidden="true" />
  ) : (
    <Archive size={ICON} weight="bold" aria-hidden="true" />
  );
  return (
    <div className="rumo-epic-actions" role="group" aria-label="Epic actions">
      {phone ? (
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <ActionIcon
              ref={props.moreRef}
              variant="default"
              size="lg"
              aria-label="More"
              className="rumo-epic-more"
            >
              <DotsThree size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              leftSection={<PencilSimple size={ICON} weight="bold" aria-hidden="true" />}
              onClick={props.onRename}
            >
              Rename
            </Menu.Item>
            <Menu.Item
              leftSection={<Smiley size={ICON} weight="bold" aria-hidden="true" />}
              onClick={props.onIcon}
            >
              Change icon
            </Menu.Item>
            <Menu.Item
              {...DANGER_MENU_ITEM}
              leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
              onClick={props.onDelete}
            >
              Delete epic
            </Menu.Item>
            <Menu.Item leftSection={toggleIcon} onClick={props.onToggle}>
              {toggleLabel}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      ) : (
        <>
          <Button
            variant="subtle"
            color="var(--rumo-danger)"
            size="compact-sm"
            leftSection={<Trash size={ICON} weight="bold" aria-hidden="true" />}
            onClick={props.onDelete}
          >
            Delete epic
          </Button>
          <Button
            ref={props.toggleRef}
            variant="default"
            size="compact-sm"
            leftSection={toggleIcon}
            loading={busy === 'close' || busy === 'reopen'}
            onClick={props.onToggle}
          >
            {toggleLabel}
          </Button>
        </>
      )}
    </div>
  );
}

function Strip(props: { readonly epic: EpicEntry; readonly actions: EpicActions }): ReactNode {
  const { epic, actions } = props;
  const { choose } = useEpicFilter();
  const tier = useLayoutTier();
  const phone = tier === 'phone';
  const [renaming, setRenaming] = useState(false);
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<Doing | null>(null);
  const [failed, setFailed] = useState<Doing | null>(null);

  const run = async (doing: Doing, call: () => Promise<void>): Promise<boolean> => {
    setBusy(doing);
    setFailed(null);
    try {
      await call();
      return true;
    } catch {
      setFailed(doing);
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

  const failure = failed === null || failed === 'delete' ? null : FAILURES[failed];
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
    <section className="rumo-epic-strip" aria-label="Epic summary" data-tier={tier}>
      <div className="rumo-epic-row">
        {phone ? null : (
          <div className="rumo-epic-head">
            <IconPicker
              value={epic.icon ?? ''}
              name={epic.label}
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
        <Actions
          epic={epic}
          phone={phone}
          moreRef={moreButton}
          toggleRef={toggleButton}
          busy={busy}
          onRename={() => setRenaming(true)}
          onIcon={() => setPicking(true)}
          onDelete={() => {
            setFailed(null);
            setConfirming(true);
          }}
          onToggle={toggle}
        />
      </div>
      {lineFailure === null ? null : (
        <p className="rumo-epic-error" data-line={lineEdge} role="alert">
          {lineFailure}
        </p>
      )}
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
        {...(failed === 'delete' ? { error: FAILURES.delete } : {})}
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
