const RUNS_ON = '.rumo-details [role="combobox"][aria-label^="Runs on"]';
const COLLAPSED = '.rumo-details-bar';

const CLOSED_GROUP =
  '.rumo-details-group:has([aria-label^="Runs on"]) [aria-expanded="false"].rumo-details-toggle';

const focusRunsOn = (): boolean => {
  const closed = document.querySelector<HTMLElement>(CLOSED_GROUP);
  if (closed !== null) {
    closed.click();
    requestAnimationFrame(focusRunsOn);
    return true;
  }
  const control = document.querySelector<HTMLElement>(RUNS_ON);
  control?.scrollIntoView({ block: 'center' });
  control?.focus({ preventScroll: true });
  return control !== null;
};

export function showRunsOn(): void {
  if (focusRunsOn()) return;
  document.querySelector<HTMLElement>(COLLAPSED)?.click();
  // The sidebar takes the focus itself once it has opened.
  requestAnimationFrame(() => requestAnimationFrame(focusRunsOn));
}

const NO_FOLDER = /no directory|not on this machine/iu;

export const lacksFolder = (detail: string | null): boolean => NO_FOLDER.test(detail ?? '');
