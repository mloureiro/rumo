import type { MachineState } from '@rumo/contract';

import type { BadgeLook } from '../../components/badge-maps.js';
import { CheckCircle, Circle, Question, WarningCircle, WifiSlash } from '../../components/icons.js';
import type { PresenceWord } from './machine-model.js';

const quiet = (status: string): Pick<BadgeLook, 'color' | 'background'> => ({
  color: `var(--rumo-status-${status})`,
  background: `var(--rumo-status-${status}-subtle)`,
});

export const PRESENCE_LOOKS: Readonly<Record<PresenceWord, BadgeLook>> = {
  Online: { label: 'Online', icon: Circle, weight: 'fill', ...quiet('done') },
  Offline: { label: 'Offline', icon: WifiSlash, weight: 'bold', ...quiet('backlog') },
  'Never seen': { label: 'Never seen', icon: Question, weight: 'bold', ...quiet('backlog') },
};

const needsAction = {
  color: 'var(--rumo-text-strong)',
  background: 'var(--rumo-status-needs-me-subtle)',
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
