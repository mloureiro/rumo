import { ActionIcon, Button } from '@mantine/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { currentBridge } from '../bridge/current.js';
import { NewTaskDialog } from '../new-task/index.js';
import { Plus } from './icons.js';
import { useCompactShell } from './layout-tier.js';

interface NewTaskValue {
  readonly opened: boolean;
  readonly enabled: boolean;
  open(): void;
  close(): void;
}

const NewTaskContext = createContext<NewTaskValue | null>(null);

export const useNewTask = (): NewTaskValue => {
  const value = useContext(NewTaskContext);
  if (value === null) throw new Error('useNewTask needs a NewTaskProvider');
  return value;
};

const NEW_TASK_EVENT = 'rumo:new-task';

const isTyping = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
};

export function NewTaskProvider(props: {
  readonly enabled: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const { enabled, children } = props;
  const [opened, setOpened] = useState(false);
  const open = useCallback(() => setOpened(enabled), [enabled]);
  const close = useCallback(() => setOpened(false), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!enabled || event.key !== 'c' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.defaultPrevented || isTyping(event.target)) return;
      event.preventDefault();
      setOpened(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [enabled]);

  useEffect(() => {
    if (currentBridge()?.kind !== 'client-app') return undefined;
    window.addEventListener(NEW_TASK_EVENT, open);
    return () => window.removeEventListener(NEW_TASK_EVENT, open);
  }, [open]);

  const value = useMemo(() => ({ opened, enabled, open, close }), [opened, enabled, open, close]);
  return (
    <NewTaskContext.Provider value={value}>
      {children}
      <NewTaskDialog opened={opened && enabled} onClose={close} />
    </NewTaskContext.Provider>
  );
}

export function NewTaskButton(): ReactNode {
  const { enabled, open } = useNewTask();
  const compact = useCompactShell();
  if (!enabled) return null;
  if (compact) {
    return (
      <ActionIcon size={44} aria-label="New task" onClick={open}>
        <Plus size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
      </ActionIcon>
    );
  }
  return (
    <Button
      leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
      onClick={open}
    >
      New task
    </Button>
  );
}
