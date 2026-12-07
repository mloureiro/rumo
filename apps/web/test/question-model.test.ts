import { describe, expect, it } from 'vitest';

import {
  missingAnswerText,
  unansweredIndexes,
  type Choice,
  type Question,
} from '../src/routes/task/question-model.js';

const question = (multiSelect: boolean): Question => ({
  header: '',
  question: 'Which?',
  multiSelect,
  options: [{ label: 'A', description: null, recommended: false }],
});

const picked: Choice = { picks: ['A'], other: '' };
const empty: Choice = { picks: [], other: '' };

describe('unansweredIndexes()', () => {
  it.each([
    ['no question has a gap', [question(false)], [picked], []],
    ['one question has a gap', [question(false), question(false)], [picked, empty], [1]],
    [
      'several have gaps',
      [question(false), question(true), question(false)],
      [empty, empty, picked],
      [0, 1],
    ],
    ['a multi-select with nothing picked', [question(true)], [empty], [0]],
    ['typed text counts as an answer', [question(true)], [{ picks: [], other: ' text ' }], []],
    ['whitespace alone does not', [question(false)], [{ picks: [], other: '   ' }], [0]],
    ['a missing choice is unanswered', [question(false)], [], [0]],
  ] as const)('%s', (_name, questions, choices, expected) => {
    expect(unansweredIndexes(questions, choices)).toEqual(expected);
  });
});

describe('missingAnswerText()', () => {
  it.each([
    [1, [], ''],
    [1, [0], 'Pick an answer'],
    [3, [1], 'Question 2 has no answer'],
    [3, [0, 2], '2 questions have no answer'],
  ] as const)('%i questions, missing %j', (count, missing, expected) => {
    expect(missingAnswerText(count, missing)).toBe(expected);
  });
});
