import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';

import { DismissButton } from './DismissButton.js';
import { Notice } from './Notice.js';
import './toasts.css';

export const BRIEF_TOAST_MS = 6000;

export type ToastLife = 'brief' | 'lasting';

export interface Toast {
  readonly id: number;
  readonly message: string;
  readonly life: ToastLife;
}

export interface ToastHub {
  push(message: string, life: ToastLife): void;
  dismiss(id: number): void;
  subscribe(listener: () => void): () => void;
  snapshot(): readonly Toast[];
}

export const createToastHub = (): ToastHub => {
  let toasts: readonly Toast[] = [];
  let nextId = 1;
  const listeners = new Set<() => void>();
  const emit = (): void => listeners.forEach((listener) => listener());
  return {
    push: (message, life) => {
      toasts = [...toasts.filter((toast) => toast.life !== 'brief'), { id: nextId, message, life }];
      nextId += 1;
      emit();
    },
    dismiss: (id) => {
      toasts = toasts.filter((toast) => toast.id !== id);
      emit();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => toasts,
  };
};

const ToastContext = createContext<ToastHub | null>(null);

export const useToasts = (): ToastHub => {
  const hub = useContext(ToastContext);
  if (hub === null) throw new Error('useToasts needs a ToastProvider');
  return hub;
};

export function ToastProvider(props: { readonly hub: ToastHub; readonly children: ReactNode }) {
  return <ToastContext.Provider value={props.hub}>{props.children}</ToastContext.Provider>;
}

function ToastNotice(props: { readonly toast: Toast; readonly hub: ToastHub }): ReactNode {
  const { toast, hub } = props;
  const [pointerOver, setPointerOver] = useState(false);
  const [focusInside, setFocusInside] = useState(false);
  const held = pointerOver || focusInside;

  useEffect(() => {
    if (toast.life !== 'brief' || held) return undefined;
    const timer = setTimeout(() => hub.dismiss(toast.id), BRIEF_TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast.id, toast.life, held, hub]);

  return (
    <div
      onPointerEnter={() => setPointerOver(true)}
      onPointerLeave={() => setPointerOver(false)}
      onFocus={() => setFocusInside(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocusInside(false);
      }}
    >
      <Notice tone="danger" action={<DismissButton onDismiss={() => hub.dismiss(toast.id)} />}>
        {toast.message}
      </Notice>
    </div>
  );
}

export function Toasts(props: { readonly bottom?: string }): ReactNode {
  const hub = useToasts();
  const toasts = useSyncExternalStore(hub.subscribe, hub.snapshot);
  const style =
    props.bottom === undefined
      ? undefined
      : ({ '--rumo-toasts-bottom': props.bottom } as CSSProperties);
  return (
    <div className="rumo-toasts" style={style}>
      {toasts.map((toast) => (
        <ToastNotice key={toast.id} toast={toast} hub={hub} />
      ))}
    </div>
  );
}

export const useToastHub = (): ToastHub => useMemo(createToastHub, []);
