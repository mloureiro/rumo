import { act } from '@testing-library/react';
import { vi } from 'vitest';

import { DOWN_INTERVAL_MS, SILENT_AFTER_MS, type ConnectionCheck } from '../src/servers/index.js';
import type { FakeBoard } from './fake-board.js';
import { upCheck } from './render.js';

export const advance = (ms: number): Promise<void> =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

export const wake = (): void => act(() => void window.dispatchEvent(new Event('focus')));

interface Silenced {
  readonly check?: ConnectionCheck;
  readonly fetch?: FakeBoard['fetch'];
}

export const silentServer = ({ check = upCheck, fetch }: Silenced = {}) => {
  let silent = false;
  const answer = fetch?.getMockImplementation();
  if (answer !== undefined) {
    fetch?.mockImplementation(async (input, init) => {
      if (silent) throw new TypeError('Failed to fetch');
      return answer(input, init);
    });
  }
  const switched: ConnectionCheck = (server, transport) =>
    silent ? Promise.resolve({ state: 'unreachable' }) : check(server, transport);
  return {
    check: switched,
    async fallSilent(): Promise<void> {
      silent = true;
      wake();
      // One interval more than the rule needs: a request sent before the silence may still answer.
      await advance(SILENT_AFTER_MS + 2 * DOWN_INTERVAL_MS);
    },
    async answerAgain(): Promise<void> {
      silent = false;
      wake();
      await advance(100);
    },
  };
};
