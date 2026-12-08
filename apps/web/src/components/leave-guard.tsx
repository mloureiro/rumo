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
import { useBlocker } from 'react-router';

import { ConfirmDialog } from './ConfirmDialog.js';
import { ArrowCounterClockwise } from './icons.js';

interface LeaveGuard {
  readonly unsaved: string | null;
  setUnsaved(label: string | null, discard?: () => void): void;
}

const LeaveGuardContext = createContext<LeaveGuard>({
  unsaved: null,
  setUnsaved: () => undefined,
});

export function LeaveGuardProvider(props: { readonly children: ReactNode }): ReactNode {
  const [unsaved, setUnsaved] = useState<string | null>(null);
  const discard = useRef<(() => void) | null>(null);
  const register = useCallback((label: string | null, onDiscard?: () => void): void => {
    discard.current = onDiscard ?? null;
    setUnsaved(label);
  }, []);
  const value = useMemo<LeaveGuard>(() => ({ unsaved, setUnsaved: register }), [unsaved, register]);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      unsaved !== null &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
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
        opened={blocker.state === 'blocked'}
        title="Discard changes?"
        onClose={() => blocker.reset?.()}
        confirmLabel="Discard changes"
        confirmIcon={
          <ArrowCounterClockwise size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
        }
        onConfirm={() => {
          discard.current?.();
          discard.current = null;
          setUnsaved(null);
          blocker.proceed?.();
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
