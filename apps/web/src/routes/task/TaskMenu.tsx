import { Button, Menu } from '@mantine/core';
import type { ReactNode } from 'react';

import {
  CaretDown,
  DotsThree,
  GitFork,
  NotePencil,
  PencilSimple,
  Scroll,
} from '../../components/icons.js';

const ICON = 'var(--rumo-icon-md)';

export interface TaskMenuItems {
  readonly onTranscript: (() => void) | null;
  readonly onRename: () => void;
  readonly onEditPrompt: (() => void) | null;
  readonly onFork: (() => void) | null;
}

export function TaskMenu(props: {
  readonly compact: boolean;
  readonly items: TaskMenuItems;
}): ReactNode {
  const { compact, items } = props;
  const entries: { label: string; icon: ReactNode; run: () => void }[] = [];
  if (compact && items.onTranscript !== null) {
    entries.push({
      label: 'Transcript',
      icon: <Scroll size={ICON} weight="bold" aria-hidden="true" />,
      run: items.onTranscript,
    });
  }
  if (compact) {
    entries.push({
      label: 'Rename',
      icon: <PencilSimple size={ICON} weight="bold" aria-hidden="true" />,
      run: items.onRename,
    });
  }
  if (items.onEditPrompt !== null) {
    entries.push({
      label: 'Edit prompt',
      icon: <NotePencil size={ICON} weight="bold" aria-hidden="true" />,
      run: items.onEditPrompt,
    });
  }
  if (items.onFork !== null) {
    entries.push({
      label: 'Fork',
      icon: <GitFork size={ICON} weight="bold" aria-hidden="true" />,
      run: items.onFork,
    });
  }
  if (entries.length === 0) return null;
  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        {compact ? (
          <button type="button" className="rumo-task-icon-button" aria-label="Task actions menu">
            <DotsThree size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
          </button>
        ) : (
          <Button
            variant="default"
            rightSection={<CaretDown size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />}
          >
            Task
          </Button>
        )}
      </Menu.Target>
      <Menu.Dropdown>
        {entries.map((entry) => (
          <Menu.Item key={entry.label} leftSection={entry.icon} onClick={entry.run}>
            {entry.label}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
