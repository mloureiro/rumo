import { ActionIcon, Button } from '@mantine/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { currentBridge } from '../bridge/current.js';
import { NewTaskDialog, type NewTaskPreset } from '../new-task/index.js';
import { Plus } from './icons.js';
import { useCompactShell } from './layout-tier.js';

interface NewTaskValue {
  readonly opened: boolean;
  readonly enabled: boolean;
  open(preset?: NewTaskPreset): void;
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

export const isNewTaskKey = (event: KeyboardEvent): boolean =>
  event.key === 'c' &&
  !(event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) &&
  !isTyping(event.target);

export function NewTaskProvider(props: {
  readonly enabled: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const { enabled, children } = props;
  const [opened, setOpened] = useState(false);
  const [preset, setPreset] = useState<NewTaskPreset | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const open = useCallback(
    (next?: NewTaskPreset) => {
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPreset(next === undefined ? null : { ...next });
      setOpened(enabled);
    },
    [enabled],
  );
  const close = useCallback(() => {
    setPreset(null);
    setOpened(false);
    if (opener.current?.isConnected === true) opener.current.focus();
    opener.current = null;
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!enabled || !isNewTaskKey(event)) return;
      event.preventDefault();
      open();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [enabled, open]);

  useEffect(() => {
    if (currentBridge()?.kind !== 'client-app') return undefined;
    const onEvent = (): void => open();
    window.addEventListener(NEW_TASK_EVENT, onEvent);
    return () => window.removeEventListener(NEW_TASK_EVENT, onEvent);
  }, [open]);

  const value = useMemo(() => ({ opened, enabled, open, close }), [opened, enabled, open, close]);
  return (
    <NewTaskContext.Provider value={value}>
      {children}
      <NewTaskDialog opened={opened && enabled} preset={preset} onClose={close} />
    </NewTaskContext.Provider>
  );
}

export function NewTaskButton(): ReactNode {
  const { enabled, opened, open } = useNewTask();
  const compact = useCompactShell();
  if (!enabled) return null;
  if (compact) {
    return (
      <ActionIcon
        size={44}
        className="rumo-header-new-compact"
        variant={opened ? 'default' : 'filled'}
        aria-label="New task"
        aria-expanded={opened}
        aria-keyshortcuts="c"
        onClick={() => open()}
      >
        <Plus size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
      </ActionIcon>
    );
  }
  return (
    <Button
      className="rumo-header-new"
      variant={opened ? 'default' : 'filled'}
      aria-expanded={opened}
      aria-keyshortcuts="c"
      rightSection={<kbd className="rumo-header-new-key" data-key="C" aria-hidden="true" />}
      leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
      onClick={() => open()}
    >
      New task
    </Button>
  );
}
