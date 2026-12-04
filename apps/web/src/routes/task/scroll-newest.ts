const SETTLE_MS = 3_000;
const USER_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

export function alignNewest(target: HTMLElement): void {
  const panel = document.querySelector<HTMLElement>('[data-pinned-panel]');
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
  return stop;
}
