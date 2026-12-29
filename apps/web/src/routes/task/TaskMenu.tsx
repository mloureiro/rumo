import { Menu } from '@mantine/core';
import { Fragment, useState, type ReactNode } from 'react';

import { DANGER_MENU_ITEM } from '../../components/danger-menu-item.js';
import {
  Archive,
  ArrowCounterClockwise,
  CheckCircle,
  CircleDashed,
  DotsThree,
  GitFork,
  NotePencil,
  PencilSimple,
  Scroll,
  Stop,
} from '../../components/icons.js';

const ICON = 'var(--rumo-icon-md)';

export interface TaskMenuItems {
  readonly onMarkDone: (() => void) | null;
  readonly onRename: (() => void) | null;
  readonly onEditPrompt: (() => void) | null;
  readonly onStop: (() => void) | null;
  readonly onRerun: (() => void) | null;
  readonly onMoveToBacklog: (() => void) | null;
  readonly onFork: (() => void) | null;
  readonly onTranscript: (() => void) | null;
  readonly onClose: (() => void) | null;
}

export function TaskMenu(props: {
  readonly items: TaskMenuItems;
  readonly busy: boolean;
}): ReactNode {
  const { items, busy } = props;
  const [keepsFocus, setKeepsFocus] = useState(false);
  const entries = [
    { label: 'Mark done', Icon: CheckCircle, run: items.onMarkDone, acts: true },
    { label: 'Rename', Icon: PencilSimple, run: items.onRename, acts: false },
    { label: 'Edit prompt', Icon: NotePencil, run: items.onEditPrompt, acts: false },
    { label: 'Stop', Icon: Stop, run: items.onStop, acts: true },
    { label: 'Re-run fresh', Icon: ArrowCounterClockwise, run: items.onRerun, acts: true },
    { label: 'Move to Backlog', Icon: CircleDashed, run: items.onMoveToBacklog, acts: true },
    { label: 'Fork', Icon: GitFork, run: items.onFork, acts: false },
    { label: 'Transcript', Icon: Scroll, run: items.onTranscript, acts: false },
    { label: 'Close', Icon: Archive, run: items.onClose, acts: true },
  ];
  return (
    <Menu
      position="bottom-end"
      withinPortal
      returnFocus={!keepsFocus}
      onOpen={() => setKeepsFocus(false)}
    >
      <Menu.Target>
        <button
          type="button"
          className="rumo-task-icon-button rumo-task-menu"
          aria-label="Task actions menu"
        >
          <DotsThree size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
        </button>
      </Menu.Target>
      <Menu.Dropdown>
        {entries.map(({ label, Icon, run, acts }) => {
          if (run === null) return null;
          const danger = label === 'Close';
          return (
            <Fragment key={label}>
              {danger ? <Menu.Divider /> : null}
              <Menu.Item
                leftSection={<Icon size={ICON} weight="bold" aria-hidden="true" />}
                disabled={acts && busy}
                onClick={() => {
                  setKeepsFocus(label === 'Rename');
                  run();
                }}
                {...(danger ? DANGER_MENU_ITEM : {})}
              >
                {label}
              </Menu.Item>
            </Fragment>
          );
        })}
      </Menu.Dropdown>
    </Menu>
  );
}
