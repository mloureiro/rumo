import { describe, expect, it } from 'vitest';

import { settingsBlocked } from '../src/components/shell-state.js';
import type { ConnectionView } from '../src/servers/index.js';
import { serverVersion } from './versions.js';

const server = serverVersion();

const VIEWS: readonly (readonly [string, ConnectionView | null, boolean])[] = [
  ['up', { state: 'up', server }, false],
  ['no active server', null, true],
  ['checking', { state: 'checking' }, true],
  ['unreachable', { state: 'unreachable' }, true],
  ['timeout', { state: 'timeout' }, true],
  ['server error', { state: 'server-error', status: 500 }, true],
  ['signed out', { state: 'signed-out', server }, true],
  ['needs pairing', { state: 'needs-pairing', server }, true],
  ['client too old', { state: 'too-old', message: 'm', server }, true],
  ['server too old', { state: 'too-new', message: 'm', server }, true],
];

describe('settingsBlocked', () => {
  it.each(VIEWS)(
    '[web-271] with the connection %s and the key unlocked',
    (_name, view, blocked) => {
      expect(settingsBlocked(view, 'unlocked')).toBe(blocked);
    },
  );

  it.each(['idle', 'failed', 'setup', 'locked', 'forget'] as const)(
    '[web-271] with the connection up and the key %s',
    (status) => {
      expect(settingsBlocked({ state: 'up', server }, status)).toBe(true);
    },
  );
});
