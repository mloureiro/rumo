import type { PillOption } from '../components/pill-option.js';
import type { EpicEntry } from './fetch-epics.js';

export const NO_EPIC_VALUE = '';
export const NO_EPIC_LABEL = 'No epic';
export const LOADING_EPIC_LABEL = 'Loading epics';

export function epicOptions(
  epics: readonly Pick<EpicEntry, 'id' | 'projectId' | 'label' | 'closed'>[],
  projectId: string,
  current: string | null,
  extras: { readonly alsoOffer?: string | null; readonly pending?: boolean } = {},
): readonly PillOption[] {
  const { alsoOffer = null, pending = false } = extras;
  const inProject = epics.filter((epic) => epic.projectId === projectId);
  const listed: PillOption[] = inProject
    .filter((epic) => !epic.closed || epic.id === current || epic.id === alsoOffer)
    .map((epic) => ({
      value: epic.id,
      label: epic.closed ? `${epic.label} · closed` : epic.label,
    }));
  if (current !== null && !inProject.some((epic) => epic.id === current)) {
    listed.push({ value: current, label: pending ? LOADING_EPIC_LABEL : 'Unknown epic' });
  }
  return [{ value: NO_EPIC_VALUE, label: NO_EPIC_LABEL }, ...listed];
}

export function loadingEpicOptions(current: string | null): readonly PillOption[] {
  return current === null
    ? [{ value: NO_EPIC_VALUE, label: NO_EPIC_LABEL }]
    : [{ value: current, label: LOADING_EPIC_LABEL }];
}
