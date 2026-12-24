import { PRIORITIES, type Priority } from '@rumo/contract';
import type { ReactNode } from 'react';

import { PRIORITY_LABELS } from './badge-maps.js';
import { DetailPill } from './DetailPill.js';
import { ArrowDown, ArrowUp, Equals, Flame } from './icons.js';

const ICON = 'var(--rumo-icon-md)';

const PRIORITY_ICONS = {
  urgent: Flame,
  high: ArrowUp,
  normal: Equals,
  low: ArrowDown,
} as const;

const OPTIONS = PRIORITIES.map((priority) => ({
  value: priority,
  label: PRIORITY_LABELS[priority],
}));

const isPriority = (value: string): value is Priority =>
  (PRIORITIES as readonly string[]).includes(value);

export function PriorityPill(props: {
  readonly value: Priority;
  readonly onPick: (priority: Priority) => void;
  readonly saving?: boolean;
  readonly named?: boolean;
}): ReactNode {
  return (
    <DetailPill
      label="Priority"
      value={props.value}
      options={OPTIONS}
      saving={props.saving ?? false}
      named={props.named ?? false}
      icon={(value) => {
        const Glyph = isPriority(value) ? PRIORITY_ICONS[value] : Equals;
        return (
          <Glyph
            size={ICON}
            weight={value === 'urgent' ? 'fill' : 'bold'}
            data-priority={value}
            aria-hidden="true"
          />
        );
      }}
      tone={(value) => (value === 'urgent' || value === 'high' ? value : undefined)}
      onPick={(value) => {
        if (isPriority(value)) props.onPick(value);
      }}
    />
  );
}
