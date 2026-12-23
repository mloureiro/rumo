import type { Priority, TaskStatus } from '@rumo/contract';
import type { Icon, IconWeight } from '@phosphor-icons/react';

import {
  Archive,
  ArrowUp,
  CheckCircle,
  Circle,
  CircleDashed,
  CircleHalf,
  Clock,
  Flame,
  PauseCircle,
  Sparkle,
  StopCircle,
  WarningCircle,
} from './icons.js';

export type BadgeStatus = TaskStatus | 'closed' | 'paused' | 'ended';

export interface BadgeLook {
  readonly label: string;
  readonly icon: Icon;
  readonly weight: IconWeight;
  readonly color: string;
  readonly background: string;
  readonly border?: string;
}

const quiet = (
  status: string,
  label: string,
  icon: Icon,
  weight: IconWeight = 'bold',
): BadgeLook => ({
  label,
  icon,
  weight,
  color: `var(--rumo-status-${status})`,
  background: `var(--rumo-status-${status}-subtle)`,
});

export const STATUS_LOOKS: Readonly<Record<BadgeStatus, BadgeLook>> = {
  backlog: quiet('backlog', 'Backlog', CircleDashed),
  todo: quiet('todo', 'Todo', Circle),
  waiting: quiet('waiting', 'Waiting', Clock),
  running: quiet('running', 'Running', CircleHalf),
  'needs-me': {
    label: 'Needs me',
    icon: WarningCircle,
    weight: 'fill',
    color: 'var(--rumo-text-on-needs-me)',
    background: 'var(--rumo-status-needs-me)',
  },
  done: quiet('done', 'Done', CheckCircle, 'fill'),
  closed: quiet('backlog', 'Closed', Archive),
  paused: quiet('backlog', 'Paused', PauseCircle),
  ended: quiet('backlog', 'Ended', StopCircle),
};

export const PROPOSED_LOOK: BadgeLook = {
  label: 'Proposed',
  icon: Sparkle,
  weight: 'fill',
  color: 'var(--rumo-proposal)',
  background: 'var(--rumo-proposal-subtle)',
};

export const PRIORITY_LABELS: Readonly<Record<Priority, string>> = {
  urgent: 'Urgent',
  high: 'High',
  normal: 'Normal',
  low: 'Low',
};

export const PRIORITY_LOOKS: Readonly<Partial<Record<Priority, BadgeLook>>> = {
  urgent: {
    label: 'Urgent',
    icon: Flame,
    weight: 'fill',
    color: 'var(--rumo-text-on-priority-urgent)',
    background: 'var(--rumo-priority-urgent)',
  },
  high: {
    label: 'High',
    icon: ArrowUp,
    weight: 'bold',
    color: 'var(--rumo-priority-high)',
    background: 'var(--rumo-priority-high-subtle)',
    border: 'var(--rumo-priority-high)',
  },
};
