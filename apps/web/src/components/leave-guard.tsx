import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router';

import { ConfirmDialog } from './ConfirmDialog.js';
import { ArrowCounterClockwise } from './icons.js';

interface LeaveGuard {
  readonly unsaved: string | null;
  setUnsaved(label: string | null, discard?: () => void): void;
  ask(to: string): void;
}

const LeaveGuardContext = createContext<LeaveGuard>({
  unsaved: null,
  setUnsaved: () => undefined,
  ask: () => undefined,
});

export function LeaveGuardProvider(props: { readonly children: ReactNode }): ReactNode {
  const navigate = useNavigate();
  const [unsaved, setUnsaved] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const discard = useRef<(() => void) | null>(null);
  const register = useCallback((label: string | null, onDiscard?: () => void): void => {
    discard.current = onDiscard ?? null;
    setUnsaved(label);
  }, []);
  const value = useMemo<LeaveGuard>(
    () => ({ unsaved, setUnsaved: register, ask: setPending }),
    [unsaved, register],
  );

  useEffect(() => {
    if (unsaved === null) return undefined;
    const warn = (event: BeforeUnloadEvent): void => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  return (
    <LeaveGuardContext.Provider value={value}>
      {props.children}
      <ConfirmDialog
        opened={pending !== null}
        title="Discard changes?"
        onClose={() => setPending(null)}
        confirmLabel="Discard changes"
        confirmIcon={
          <ArrowCounterClockwise size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
        }
        onConfirm={() => {
          const target = pending;
          setPending(null);
          discard.current?.();
          discard.current = null;
          setUnsaved(null);
          if (target !== null) void navigate(target);
        }}
      >
        Your edits to {unsaved} are not saved.
      </ConfirmDialog>
    </LeaveGuardContext.Provider>
  );
}

export function useUnsavedEdits(label: string | null, onDiscard?: () => void): void {
  const { setUnsaved } = useContext(LeaveGuardContext);
  const latest = useRef(onDiscard);
  latest.current = onDiscard;
  useEffect(() => {
    setUnsaved(label, () => latest.current?.());
    return () => setUnsaved(null);
  }, [setUnsaved, label]);
}

export function useGuardedClick(): (to: string) => (event: MouseEvent) => void {
  const { unsaved, ask } = useContext(LeaveGuardContext);
  return useCallback(
    (to) => (event) => {
      if (unsaved === null) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
        return;
      event.preventDefault();
      ask(to);
    },
    [unsaved, ask],
  );
}
