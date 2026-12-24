export const SCOPE_PILL_CLASS = 'rumo-scope-pill';

export const focusScopePill = (): void =>
  document.querySelector<HTMLElement>(`.${SCOPE_PILL_CLASS}`)?.focus();
