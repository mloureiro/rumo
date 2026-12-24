import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { ConnectionState } from '../src/servers/index.js';
import { checkReturning, renderApp, serverVersion } from './render.js';

const gates: readonly (readonly [string, ConnectionState, string])[] = [
  ['sign-in', { state: 'signed-out', server: serverVersion() }, 'Sign in'],
  ['pairing', { state: 'needs-pairing', server: serverVersion() }, 'Pairing needed'],
  [
    'version',
    { state: 'too-old', message: 'Update it.', server: serverVersion() },
    'Client too old',
  ],
];

describe('gate card', () => {
  it.each(gates)(
    '[web-530] the %s screen names the server and reaches the server list',
    async (_screen, state, heading) => {
      const { user } = renderApp({ check: checkReturning(state) });
      expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
      expect(screen.getByText('localhost')).toBeInTheDocument();
      expect(screen.getByText('http://localhost')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Servers…' }));
      expect(await screen.findByRole('list', { name: 'Servers' })).toBeInTheDocument();
    },
  );
});
