import { PRIORITIES, type Priority } from '@rumo/contract';
import type { ReactNode } from 'react';

import { PRIORITY_LABELS } from '../components/badge-maps.js';
import { ArrowDown, ArrowUp, Equals, Flame } from '../components/icons.js';
import { Segments, type Segment } from './Segments.js';

const ICON = 'var(--rumo-icon-sm)';

const PRIORITY_OPTIONS: Record<Priority, Segment<Priority>> = {
  urgent: {
    value: 'urgent',
    label: PRIORITY_LABELS.urgent,
    tone: 'urgent',
    icon: <Flame size={ICON} weight="fill" aria-hidden="true" />,
  },
  high: {
    value: 'high',
    label: PRIORITY_LABELS.high,
    tone: 'high',
    icon: <ArrowUp size={ICON} weight="bold" aria-hidden="true" />,
  },
  normal: {
    value: 'normal',
    label: PRIORITY_LABELS.normal,
    icon: <Equals size={ICON} weight="bold" aria-hidden="true" />,
  },
  low: {
    value: 'low',
    label: PRIORITY_LABELS.low,
    icon: <ArrowDown size={ICON} weight="bold" aria-hidden="true" />,
  },
};

const PRIORITY_SEGMENTS = PRIORITIES.map((priority) => PRIORITY_OPTIONS[priority]);

export function PrioritySegments(props: {
  readonly value: Priority;
  readonly onChange: (value: Priority) => void;
}): ReactNode {
  return (
    <Segments
      label="Priority"
      value={props.value}
      options={PRIORITY_SEGMENTS}
      onChange={props.onChange}
    />
  );
}
