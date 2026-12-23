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
import { focusPageStart } from './page-start.js';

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
  const returnTo = useRef<HTMLElement | null>(null);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const blocks =
      unsaved !== null &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search);
    if (blocks && document.activeElement instanceof HTMLElement) {
      returnTo.current ??= document.activeElement;
    }
    return blocks;
  });
  const previousState = useRef(blocker.state);

  // Mantine's focus return can record the dialog's own Cancel, which its trap focuses first.
  useEffect(() => {
    const closed = previousState.current === 'blocked' && blocker.state !== 'blocked';
    previousState.current = blocker.state;
    if (!closed) return;
    if (returnTo.current?.isConnected === true) returnTo.current.focus({ preventScroll: true });
    else focusPageStart();
    returnTo.current = null;
  }, [blocker.state]);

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
          returnTo.current = null;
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

export function useHasUnsavedEdits(): boolean {
  return useContext(LeaveGuardContext).unsaved !== null;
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
