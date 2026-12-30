import { ActionIcon, Button, VisuallyHidden } from '@mantine/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { currentBridge } from '../bridge/current.js';
import { NewTaskDialog, type NewTaskPreset } from '../new-task/index.js';
import { Plus } from './icons.js';
import { useCompactShell } from './layout-tier.js';
import { useSilentReason } from './use-silent-reason.js';

interface NewTaskValue {
  readonly opened: boolean;
  readonly enabled: boolean;
  readonly blocked: string | null;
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
  const { children } = props;
  const silent = useSilentReason('New task');
  const blocked = props.enabled ? silent : null;
  const enabled = props.enabled && blocked === null;
  const [opened, setOpened] = useState(false);
  const [preset, setPreset] = useState<NewTaskPreset | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const open = useCallback(
    (next?: NewTaskPreset) => {
      if (!enabled) return;
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPreset(next === undefined ? null : { ...next });
      setOpened(true);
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

  const value = useMemo(
    () => ({ opened, enabled, blocked, open, close }),
    [opened, enabled, blocked, open, close],
  );
  return (
    <NewTaskContext.Provider value={value}>
      {children}
      <NewTaskDialog opened={opened && props.enabled} preset={preset} onClose={close} />
    </NewTaskContext.Provider>
  );
}

export function NewTaskButton(): ReactNode {
  const { enabled, blocked, opened, open } = useNewTask();
  const compact = useCompactShell();
  const reasonId = useId();
  if (!enabled && blocked === null) return null;
  const button = {
    variant: opened ? 'default' : 'filled',
    'aria-expanded': opened,
    'aria-keyshortcuts': 'c',
    onClick: () => open(),
    ...(blocked === null
      ? {}
      : {
          'aria-disabled': true,
          'data-disabled': true,
          'aria-describedby': reasonId,
          title: blocked,
        }),
  };
  return (
    <>
      {compact ? (
        <ActionIcon size={44} className="rumo-header-new-compact" aria-label="New task" {...button}>
          <Plus size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
        </ActionIcon>
      ) : (
        <Button
          className="rumo-header-new"
          rightSection={<kbd className="rumo-header-new-key" data-key="C" aria-hidden="true" />}
          leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          {...button}
        >
          New task
        </Button>
      )}
      {blocked === null ? null : <VisuallyHidden id={reasonId}>{blocked}</VisuallyHidden>}
    </>
  );
}
