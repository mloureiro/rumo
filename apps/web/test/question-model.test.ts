import { describe, expect, it } from 'vitest';

import {
  canSubmit,
  missingAnswerText,
  restoreAnswerDraft,
  serializeAnswerDraft,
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

describe('canSubmit()', () => {
  const none = { picks: [], other: '' };
  const picked = { picks: ['Red'], other: '' };
  const several = { picks: ['Red', 'Blue'], other: '' };
  const typed = { picks: [], other: 'Teal' };
  const two = [
    { header: 'A', question: 'A?', multiSelect: false, options: [] },
    { header: 'B', question: 'B?', multiSelect: true, options: [] },
  ];

  it.each([
    ['every question picked', [picked, several], '', true],
    ['an Other text for one', [picked, typed], '', true],
    ['a question left open', [picked, none], '', false],
    ['a note alone', [none, none], 'Do neither', true],
    ['a note and some picks', [picked, none], 'and this', true],
    ['a note of spaces', [picked, none], '   ', false],
  ] as const)('[web-527] reads %s', (_name, choices, note, expected) => {
    expect(canSubmit(two, choices, note)).toBe(expected);
  });
});

describe('missingAnswerText()', () => {
  it.each([
    [[0], '1 question not answered.'],
    [[0, 2], '2 questions not answered.'],
  ] as const)('counts the missing %j', (missing, expected) => {
    expect(missingAnswerText(missing)).toBe(expected);
  });
});

describe('answer drafts', () => {
  const asked = [question(false), question(true)];

  it('[web-058] restores the typed answers of a draft saved with a note', () => {
    const saved = JSON.stringify({ others: ['', 'mine'], note: 'left unsent' });

    expect(restoreAnswerDraft(asked, saved)).toEqual([
      { picks: [], other: '' },
      { picks: [], other: 'mine' },
    ]);
  });

  it('[web-058] saves only the typed answers', () => {
    expect(serializeAnswerDraft([{ picks: ['A'], other: '' }])).toBe('');
    expect(JSON.parse(serializeAnswerDraft([{ picks: [], other: 'mine' }]))).toEqual({
      others: ['mine'],
    });
  });
});
