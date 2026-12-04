import { describe, expect, it } from 'vitest';
import { connectPhase } from '../frontend/connect-view.js';

const view = (status: string | null, canClose: boolean) => ({
  fields: [],
  connect_enabled: false,
  status,
  can_close: canClose,
});

describe('[server-app-094] Connect worker phase', () => {
  it('reads no status as the empty form', () => {
    expect(connectPhase(view(null, true))).toEqual({ phase: 'empty' });
  });

  it('reads the Connecting status as connecting while the window cannot close', () => {
    expect(connectPhase(view('Connecting…', false))).toEqual({ phase: 'connecting' });
  });

  it('reads Connected as with the machine name as connected', () => {
    expect(connectPhase(view('Connected as mac-mini', true))).toEqual({
      phase: 'connected',
      machine: 'mac-mini',
    });
  });

  it('reads any other status as a failure that keeps the reason as received', () => {
    expect(connectPhase(view('server: the token was refused (401)', true))).toEqual({
      phase: 'failed',
      headline: 'The worker could not connect',
      reason: 'server: the token was refused (401)',
    });
  });
});
