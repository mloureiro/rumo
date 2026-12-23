export const PAGE_START_ID = 'page-start';

export function focusPageStart(): void {
  document.getElementById(PAGE_START_ID)?.focus({ preventScroll: true });
}
