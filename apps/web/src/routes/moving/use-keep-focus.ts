import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

export type CardControl = 'grip' | 'title';

export interface FocusRequest {
  readonly uid: string;
  readonly control: CardControl;
  readonly next?: string | null;
  readonly box?: string;
}

const MENU = '.mantine-Menu-dropdown';

const cardNamed = (uid: string | null | undefined): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>('[data-card]')].find(
    (card) => card.dataset['card'] === uid && card.closest('[data-lifted="true"]') === null,
  ) ?? null;

const controlOf = (card: HTMLElement | null, control: CardControl): HTMLElement | null =>
  card?.querySelector<HTMLElement>(`[data-move-focus="${control}"]`) ??
  card?.querySelector<HTMLElement>('[data-move-focus]') ??
  card?.querySelector<HTMLElement>('a') ??
  null;

const headOf = (box: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(
    `[data-column="${box}"] .rumo-col-head, .rumo-rail[data-column="${box}"], [data-heading="${box}"]`,
  );

// A menu that is closing still holds the focus, and its button already says it is shut.
const inShutMenu = (element: Element): boolean => {
  const menu = element.closest(MENU);
  const button = document.getElementById(menu?.getAttribute('aria-labelledby') ?? '');
  return menu !== null && button?.getAttribute('aria-expanded') !== 'true';
};

const lost = (): boolean => {
  const active = document.activeElement;
  return active === null || active === document.body || inShutMenu(active);
};

function restore(request: FocusRequest, reveal = false): void {
  const target =
    controlOf(cardNamed(request.uid), request.control) ??
    controlOf(cardNamed(request.next), request.control) ??
    (request.box === undefined ? null : headOf(request.box));
  if (target === null) return;
  if (target !== document.activeElement) {
    if (!lost()) return;
    target.focus();
  } else if (!reveal) return;
  (target.closest('[data-card]') ?? target).scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export interface KeptFocus {
  keep(request: FocusRequest): void;
  settle(uid: string, box: string): void;
  release(): void;
}

// A card that changes place or column is taken out of the page and put back, which drops its focus.
export function useKeepFocus(): KeptFocus {
  const request = useRef<FocusRequest | null>(null);

  useLayoutEffect(() => {
    if (request.current !== null) restore(request.current);
  });

  useEffect(() => {
    const release = (event: Event): void => {
      const kept = request.current;
      const target = event.target;
      if (kept === null || !(target instanceof Element) || target.closest(MENU) !== null) return;
      const uid = target.closest<HTMLElement>('[data-card]')?.dataset['card'];
      if (
        event.type === 'focusin' &&
        uid !== undefined &&
        (uid === kept.uid || uid === kept.next)
      ) {
        return;
      }
      request.current = null;
    };
    document.addEventListener('focusin', release, true);
    document.addEventListener('pointerdown', release, true);
    return () => {
      document.removeEventListener('focusin', release, true);
      document.removeEventListener('pointerdown', release, true);
    };
  }, []);

  const keep = useCallback((next: FocusRequest): void => {
    request.current = next;
  }, []);
  const release = useCallback((): void => {
    request.current = null;
  }, []);
  const settle = useCallback((uid: string, box: string): void => {
    if (request.current?.uid !== uid) return;
    const next = { ...request.current, box };
    request.current = next;
    // The list reaches the page a task after it is written, so the card may not be drawn yet.
    // Chromium scrolls the page once more while the menu closes, which undoes an earlier reveal.
    const reveal = (): void => {
      if (request.current !== next) return;
      if (document.querySelector(MENU) === null) restore(next, true);
      else requestAnimationFrame(reveal);
    };
    setTimeout(reveal);
  }, []);
  return useRef({ keep, settle, release }).current;
}
