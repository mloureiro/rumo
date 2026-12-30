import type { BadgeLook } from '../../components/badge-maps.js';
import { Circle, Question, WifiSlash } from '../../components/icons.js';
import { quiet } from '../../components/machines/index.js';
import type { PresenceWord } from './machine-model.js';

export const PRESENCE_LOOKS: Readonly<Record<PresenceWord, BadgeLook>> = {
  Online: { label: 'Online', icon: Circle, weight: 'fill', ...quiet('done') },
  Offline: { label: 'Offline', icon: WifiSlash, weight: 'bold', ...quiet('closed') },
  Stopped: { label: 'Stopped', icon: WifiSlash, weight: 'bold', ...quiet('needs-me') },
  'Never seen': { label: 'Never seen', icon: Question, weight: 'bold', ...quiet('closed') },
};
