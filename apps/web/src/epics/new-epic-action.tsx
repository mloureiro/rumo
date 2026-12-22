import { Plus } from '../components/icons.js';
import type { PillAction } from '../components/pill-option.js';

export const NEW_EPIC_LABEL = 'New epic…';

export const newEpicAction = (onPick: () => void): PillAction => ({
  label: NEW_EPIC_LABEL,
  icon: <Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />,
  onPick,
});
