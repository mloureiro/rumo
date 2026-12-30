import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Button } from '@mantine/core';

import { DismissButton } from './DismissButton.js';
import { ArrowCounterClockwise } from './icons.js';
import { DESKTOP_QUERY } from './layout-tier.js';
import { Notice } from './Notice.js';
import { chooseSlot, chooseSlotOverPanel, type Box, type Slot } from './toast-slot.js';
import './toasts.css';

export const BRIEF_TOAST_MS = 6000;

export type ToastLife = 'brief' | 'lasting';

export type ToastTone = 'danger' | 'ok';

export interface ToastExtra {
  readonly action?: { readonly label: string; readonly run: () => void };
  readonly durationMs?: number;
}

export interface Toast extends ToastExtra {
  readonly id: number;
  readonly message: string;
  readonly life: ToastLife;
  readonly tone: ToastTone;
}

export interface ToastHub {
  push(message: string, life: ToastLife, tone?: ToastTone): void;
  confirm(message: string, extra?: ToastExtra): number;
  dismiss(id: number): void;
  subscribe(listener: () => void): () => void;
  snapshot(): readonly Toast[];
}

export const createToastHub = (): ToastHub => {
  let toasts: readonly Toast[] = [];
  let nextId = 1;
  const listeners = new Set<() => void>();
  const emit = (): void => listeners.forEach((listener) => listener());
  const add = (
    message: string,
    life: ToastLife,
    tone: ToastTone,
    extra: ToastExtra = {},
  ): number => {
    const id = nextId;
    const others = toasts.filter((toast) => toast.life !== 'brief');
    toasts = [...others, { ...extra, id, message, life, tone }];
    nextId += 1;
    emit();
    return id;
  };
  return {
    push: (message, life, tone = 'danger') => {
      add(message, life, tone);
    },
    confirm: (message, extra = {}) => add(message, 'brief', 'ok', extra),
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
    const timer = setTimeout(() => hub.dismiss(toast.id), toast.durationMs ?? BRIEF_TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast.id, toast.life, toast.durationMs, held, hub]);
  const { action } = toast;

  return (
    <div
      onPointerEnter={() => setPointerOver(true)}
      onPointerLeave={() => setPointerOver(false)}
      onFocus={() => setFocusInside(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocusInside(false);
      }}
    >
      <Notice
        tone={toast.tone}
        action={
          action === undefined ? (
            <DismissButton onDismiss={() => hub.dismiss(toast.id)} />
          ) : (
            <div className="rumo-toast-actions">
              <Button
                variant="subtle"
                size="compact-sm"
                className="rumo-toast-action"
                leftSection={
                  <ArrowCounterClockwise
                    size="var(--rumo-icon-md)"
                    weight="bold"
                    aria-hidden="true"
                  />
                }
                onClick={action.run}
              >
                {action.label}
              </Button>
              <DismissButton onDismiss={() => hub.dismiss(toast.id)} />
            </div>
          )
        }
      >
        {toast.message}
      </Notice>
    </div>
  );
}

const MODAL_DIALOG = "[role='dialog'][aria-modal='true']";
const LIST_PANEL = '.rumo-list-answer';
const TASK_ERROR = '.rumo-task-page .rumo-task-error';

const boxOf = (element: Element): Box => {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return { left, top, right, bottom };
};

const isShown = (box: Box): boolean => box.right > box.left && box.bottom > box.top;

const distanceToKeep = (): number => {
  const probe = document.createElement('div');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.height = 'calc(var(--rumo-touch-target) + var(--rumo-space-4))';
  document.body.append(probe);
  const distance = probe.getBoundingClientRect().height;
  probe.remove();
  return distance;
};

const listPanelInFront = (): boolean =>
  document.querySelector(LIST_PANEL) !== null && document.querySelector(MODAL_DIALOG) === null;

const shownBoxes = (selector: string): readonly Box[] =>
  [...document.querySelectorAll(selector)].map(boxOf).filter(isShown);

const linesSaying = (message: string, stack: HTMLElement): readonly Box[] => {
  const same = [...document.body.querySelectorAll('*')].filter(
    (element) =>
      !stack.contains(element) &&
      !element.contains(stack) &&
      element.textContent.trim() === message,
  );
  return same
    .filter((element) => !same.some((other) => other !== element && element.contains(other)))
    .map(boxOf)
    .filter(isShown);
};

const boxIn = (stack: HTMLElement, slot: Slot | null): Box => {
  if (slot === null) stack.removeAttribute('data-slot');
  else stack.setAttribute('data-slot', slot);
  return boxOf(stack);
};

function placeStack(stack: HTMLElement, message: string): readonly Box[] {
  const top = boxIn(stack, 'top');
  const bottom = boxIn(stack, 'bottom');
  const defaultSlot: Slot = boxIn(stack, null).top === top.top ? 'top' : 'bottom';
  if (listPanelInFront()) {
    const errors = [
      ...shownBoxes(`${LIST_PANEL} .rumo-task-error`),
      ...linesSaying(message, stack),
    ];
    const bar = shownBoxes(`${LIST_PANEL} section.rumo-composer`);
    const boxes = { top, bottom };
    const slot = chooseSlotOverPanel({ defaultSlot, boxes, errors, bar });
    const below = Math.max(
      ...errors.filter((error) => error.top < top.bottom).map((error) => error.bottom),
      0,
    );
    stack.style.setProperty('--rumo-toast-under', `${below}px`);
    stack.setAttribute('data-slot', slot);
    return errors;
  }
  const taskErrors = document.querySelector(MODAL_DIALOG) === null ? shownBoxes(TASK_ERROR) : [];
  if (taskErrors.length > 0) {
    stack.style.setProperty(
      '--rumo-toast-under',
      `${Math.max(...taskErrors.map((error) => error.bottom))}px`,
    );
    stack.setAttribute('data-slot', 'under-error');
    return taskErrors;
  }
  const lines = linesSaying(message, stack);
  const slot = chooseSlot({
    defaultSlot,
    boxes: { top, bottom },
    lines,
    otherFree:
      defaultSlot === 'bottom' ||
      stack.hasAttribute('data-bottom-bar') ||
      document.querySelector(MODAL_DIALOG) !== null,
    distance: distanceToKeep(),
  });
  stack.setAttribute('data-slot', slot);
  return lines;
}

function settleSlot(stack: HTMLElement, message: string): () => void {
  // The failure line renders a commit after the toast, and WebKit can scroll it into place frames later.
  let frame = 0;
  let previous: string | null = null;
  const look = (): void => {
    frame = 0;
    const lines = placeStack(stack, message);
    observer.takeRecords();
    if (lines.length === 0) {
      previous = null;
      return;
    }
    const signature = JSON.stringify(lines);
    if (signature === previous) {
      observer.disconnect();
      return;
    }
    previous = signature;
    frame = requestAnimationFrame(look);
  };
  const observer = new MutationObserver(() => {
    if (frame === 0) frame = requestAnimationFrame(look);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  look();
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}

export function Toasts(props: { readonly aboveBottomBar?: boolean }): ReactNode {
  const hub = useToasts();
  const toasts = useSyncExternalStore(hub.subscribe, hub.snapshot);
  const stackRef = useRef<HTMLDivElement>(null);
  const brief = toasts.find((toast) => toast.life === 'brief');

  useLayoutEffect(() => {
    const stack = stackRef.current;
    if (stack === null) return undefined;
    const covering = !window.matchMedia(DESKTOP_QUERY).matches || listPanelInFront();
    if (brief === undefined || !covering) {
      stack.removeAttribute('data-slot');
      return undefined;
    }
    return settleSlot(stack, brief.message);
  }, [brief]);

  return (
    <div
      ref={stackRef}
      className="rumo-toasts"
      {...(props.aboveBottomBar === true ? { 'data-bottom-bar': '' } : {})}
    >
      {toasts.map((toast) => (
        <ToastNotice key={toast.id} toast={toast} hub={hub} />
      ))}
    </div>
  );
}

export const useToastHub = (): ToastHub => useMemo(createToastHub, []);
