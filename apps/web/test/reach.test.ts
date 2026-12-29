import { describe, expect, it } from 'vitest';

import { NO_REACH, heard, missed, type Reach, type Silence } from '../src/servers/index.js';

const UNREACHABLE: Silence = { state: 'unreachable' };

type Step = { readonly answerAt: number } | { readonly failureAt: number; readonly from?: number };

const run = (steps: readonly Step[]): Reach =>
  steps.reduce<Reach>(
    (reach, step) =>
      'answerAt' in step
        ? heard(reach, step.answerAt)
        : missed(reach, UNREACHABLE, step.from ?? step.failureAt, step.failureAt),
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
];

describe('when a server that has answered is called silent', () => {
  it.each(CASES)('[web-627] %s', (_name, steps, silence) => {
    expect(run(steps).silence).toEqual(silence);
  });
});
