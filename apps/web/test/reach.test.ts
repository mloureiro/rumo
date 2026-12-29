import { describe, expect, it, vi } from 'vitest';

import { NO_REACH, heard, missed, type Reach, type Silence } from '../src/servers/index.js';
import { observed, type Transport } from '../src/transport/index.js';

const UNREACHABLE: Silence = { state: 'unreachable' };
const TIMEOUT: Silence = { state: 'timeout' };

type Step =
  | { readonly answerAt: number }
  | { readonly failureAt: number; readonly from?: number; readonly failure?: Silence };

const run = (steps: readonly Step[]): Reach =>
  steps.reduce<Reach>(
    (reach, step) =>
      'answerAt' in step
        ? heard(reach, step.answerAt)
        : missed(reach, step.failure ?? UNREACHABLE, step.from ?? step.failureAt, step.failureAt),
    NO_REACH,
  );

const CASES: readonly [string, readonly Step[], Silence | null][] = [
  ['not after one failure', [{ failureAt: 0 }], null],
  ['not after two within 7.5 s', [{ failureAt: 0 }, { failureAt: 7_499 }], null],
  ['after two 7.5 s apart', [{ failureAt: 0 }, { failureAt: 7_500 }], UNREACHABLE],
  [
    'not with an answer between the two',
    [{ failureAt: 0 }, { answerAt: 4_000 }, { failureAt: 8_000 }],
    null,
  ],
  [
    'not for a failure whose probe started before the last answer',
    [
      { failureAt: 0 },
      { answerAt: 10_000 },
      { failureAt: 11_000 },
      { failureAt: 19_000, from: 9_000 },
    ],
    null,
  ],
  [
    'no longer once it answers',
    [{ failureAt: 0 }, { failureAt: 8_000 }, { answerAt: 9_000 }],
    null,
  ],
  [
    'not when its first failure arrives long after the probe started',
    [{ failureAt: 3_600_000, from: 0 }, { failureAt: 3_603_000 }],
    null,
  ],
  [
    'not on timeouts 18 s after an answer',
    [
      { answerAt: 0 },
      { failureAt: 8_000, failure: TIMEOUT },
      { failureAt: 18_000, failure: TIMEOUT },
    ],
    null,
  ],
  [
    'on timeouts once nothing has answered for 30 s',
    [
      { answerAt: 0 },
      { failureAt: 8_000, failure: TIMEOUT },
      { failureAt: 30_000, failure: TIMEOUT },
    ],
    TIMEOUT,
  ],
  [
    'on a refusal 18 s after an answer',
    [{ answerAt: 0 }, { failureAt: 8_000 }, { failureAt: 18_000 }],
    UNREACHABLE,
  ],
  [
    'not on a timeout that follows a refusal soon after an answer',
    [{ answerAt: 0 }, { failureAt: 8_000 }, { failureAt: 18_000, failure: TIMEOUT }],
    null,
  ],
  [
    'still, when a timeout follows the refusals that declared it',
    [
      { answerAt: 0 },
      { failureAt: 3_000 },
      { failureAt: 11_000 },
      { failureAt: 19_000, failure: TIMEOUT },
    ],
    UNREACHABLE,
  ],
];

describe('when a server that has answered is called silent', () => {
  it.each(CASES)('[web-627] %s', (_name, steps, silence) => {
    expect(run(steps).silence).toEqual(silence);
  });
});

describe('what counts as an answer of the server', () => {
  it('[web-627] does not count the page a followed redirect ended on', async () => {
    const wall = Object.defineProperty(new Response('<html></html>'), 'redirected', {
      value: true,
    });
    const transport: Transport = { kind: 'same-origin', fetch: async () => wall };
    const onAnswer = vi.fn();

    await observed(transport, onAnswer).fetch('/api/client/tasks', {});

    expect(onAnswer).not.toHaveBeenCalled();
  });
});
