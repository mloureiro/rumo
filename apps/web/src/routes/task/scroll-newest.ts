const SETTLE_MS = 3_000;
const USER_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

const AT_END_SLACK_PX = 48;

export const scrollerOf = (element: Element): HTMLElement =>
  element.closest<HTMLElement>('[data-thread-scroll]') ?? document.documentElement;

export const isAtEnd = (scroller: HTMLElement): boolean =>
  scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= AT_END_SLACK_PX;

export function alignNewest(target: HTMLElement): void {
  const scroller = scrollerOf(target);
  const panel =
    scroller === document.documentElement
      ? document.querySelector<HTMLElement>('[data-pinned-panel]')
      : null;
  const covered =
    panel === null ? 0 : Math.max(0, window.innerHeight - panel.getBoundingClientRect().top);
  target.style.scrollMarginBottom = `calc(${covered}px + var(--rumo-space-2))`;
  target.scrollIntoView({ block: 'end' });
}

export function keepNewestAligned(target: HTMLElement): () => void {
  const observer = new ResizeObserver(() => alignNewest(target));
  const stop = (): void => {
    observer.disconnect();
    clearTimeout(timer);
    for (const name of USER_EVENTS) window.removeEventListener(name, stop);
  };
  const timer = setTimeout(stop, SETTLE_MS);
  for (const name of USER_EVENTS) window.addEventListener(name, stop, { passive: true });
  observer.observe(document.body);
  if (target.parentElement !== null) observer.observe(target.parentElement);
  return stop;
}
