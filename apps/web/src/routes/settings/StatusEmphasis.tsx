import { useId, type ReactNode } from 'react';

import { Kanban } from '../../components/icons.js';
import { usePhone } from '../../components/index.js';
import { Segments } from '../../new-task/index.js';
import {
  COLUMN_NAMES,
  WIDTH_KEYS,
  useColumnStates,
  type ColumnState,
  type WidthKey,
} from '../board/index.js';
import { SettingsSection } from './settings-parts.js';

export const EMPHASIS_LEAD =
  "How each column starts on this device. The column's own buttons change the same thing.";

const CHOICES: readonly { readonly value: ColumnState; readonly label: string }[] = [
  { value: 'full', label: 'Full' },
  { value: 'slice', label: 'Narrow' },
  { value: 'rail', label: 'Hidden' },
];

const nameOf = (key: WidthKey): string =>
  key === 'running' ? `${COLUMN_NAMES.running} and Waiting` : COLUMN_NAMES[key];

export function StatusEmphasis(): ReactNode {
  const { states, set } = useColumnStates();
  const phone = usePhone();
  const heading = useId();
  if (phone) return null;
  return (
    <SettingsSection id={heading} icon={Kanban} title="Status emphasis" help={EMPHASIS_LEAD}>
      <ul className="rumo-emphasis-rows">
        {WIDTH_KEYS.map((key) => (
          <li key={key} className="rumo-emphasis-row">
            <span aria-hidden="true">{nameOf(key)}</span>
            <Segments
              label={nameOf(key)}
              value={states[key]}
              options={CHOICES.map((choice) => ({ ...choice, icon: null }))}
              onChange={(next) => set(key, next)}
            />
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}
