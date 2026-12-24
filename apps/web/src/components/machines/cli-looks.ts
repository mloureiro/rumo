import type { MachineState } from '@rumo/contract';

import type { BadgeLook } from '../badge-maps.js';
import { CheckCircle, Question, WarningCircle } from '../icons.js';

export const quiet = (status: string): Pick<BadgeLook, 'color' | 'background'> => ({
  color: `var(--rumo-status-${status})`,
  background: `var(--rumo-status-${status}-subtle)`,
});

const needsAction = {
  color: 'var(--rumo-text-strong)',
  background: 'var(--rumo-warning-subtle)',
} as const;

export const CLI_LOOKS: Readonly<Record<MachineState, BadgeLook>> = {
  current: { label: 'CLI current', icon: CheckCircle, weight: 'fill', ...quiet('done') },
  outdated: { label: 'CLI outdated', icon: WarningCircle, weight: 'fill', ...needsAction },
  unknown: { label: 'CLI unknown', icon: Question, weight: 'bold', ...needsAction },
  incompatible: {
    label: 'CLI incompatible',
    icon: WarningCircle,
    weight: 'fill',
    color: 'var(--rumo-danger)',
    background: 'var(--rumo-danger-subtle)',
  },
};
