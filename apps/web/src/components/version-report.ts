import { CONTRACT } from '@rumo/contract';

import { BUILD_COMMIT } from '../build-info.js';
import type { ServerVersion } from '../servers/index.js';
import { versionLabel } from '../version-label.js';
import { PART_VERSION } from '../version.js';

const UNKNOWN_COMMIT = 'not reported';

const line = (name: string, version: string, commit: string | null, contract: number): string =>
  `${name}: ${versionLabel(version, commit)}, commit ${commit ?? UNKNOWN_COMMIT}, contract ${contract}`;

export const versionReport = ({ server, commit }: ServerVersion): string =>
  [
    line('Browser client', PART_VERSION, BUILD_COMMIT, CONTRACT),
    line('Server', server.version, commit, server.contract),
  ].join('\n');
