import { describe, expect, it } from 'vitest';

import type { OpenNote } from '../src/commands/tasks/open.js';
import { CONTINUE_PROMPT, freshPrompt, resumePrompt } from '../src/worker/prompt.js';

const TASK = 'taskAAAA';
const REPLY = `The user replied on task ${TASK}:`;
const DISMISSED = `The user dismissed your questions on task ${TASK} without answering them, and replied:`;
const THEN = 'Continue the task with this.';
const WAKE = 'rumo: wait over: the build finished';
const WATCH = 'rumo: watch build ended\n\nexit 0';

const ANSWERS_JSON = '[{"question":"which?","picks":["Tabs"]}]';

let sequence = 0;

function note(
  author: string,
  kind: string,
  text: string | null,
  extra: Partial<OpenNote> = {},
): OpenNote {
  sequence += 1;
  return {
    id: `n${sequence}`,
    author,
    kind,
    createdAt: '2026-01-01T00:00:00.000Z',
    text,
    questions: null,
    answers: kind === 'answer' && text !== null ? ANSWERS_JSON : null,
    questionNoteId: null,
    deliveredAt: null,
    suggestion: null,
    unreadable: text === null,
    ...extra,
  };
}

const owner = (text: string | null, extra: Partial<OpenNote> = {}) =>
  note('user', 'comment', text, extra);
const agent = (text: string) => note('agent', 'comment', text);

describe('the prompt of a resumed run', () => {
  const cases: readonly {
    name: string;
    notes: () => OpenNote[];
    text: string;
    ids?: (notes: OpenNote[]) => string[];
    boardIds?: (notes: OpenNote[]) => string[];
  }[] = [
    {
      name: 'drops a server event',
      notes: () => [agent('done'), note('server', 'event', 'Moved from todo to doing')],
      text: CONTINUE_PROMPT,
    },
    {
      name: 'drops a failure note',
      notes: () => [agent('done'), note('system', 'event', 'The run failed: boom')],
      text: CONTINUE_PROMPT,
    },
    {
      name: 'drops a pause report',
      notes: () => [agent('done'), note('system', 'event', 'Paused: usage limit')],
      text: CONTINUE_PROMPT,
    },
    {
      name: 'drops a comment the agent already received',
      notes: () => [agent('done'), owner('Also check the README', { deliveredAt: 'then' })],
      text: CONTINUE_PROMPT,
    },
    {
      name: 'frames an undelivered comment as the reply',
      notes: () => [agent('done'), owner('Use tabs')],
      text: `${REPLY}\n\nUse tabs\n\n${THEN}`,
      ids: (notes) => [notes[1]?.id ?? ''],
    },
    {
      name: 'keeps only the undelivered comment next to a delivered one',
      notes: () => [
        agent('done'),
        owner('Also check the README', { deliveredAt: 'then' }),
        owner('Now finish'),
      ],
      text: `${REPLY}\n\nNow finish\n\n${THEN}`,
      ids: (notes) => [notes[2]?.id ?? ''],
    },
    {
      name: 'frames an answer under Answers:',
      notes: () => [note('agent', 'question', 'which?'), note('user', 'answer', '1. Tabs')],
      text: `${REPLY}\n\nAnswers:\n1. Tabs\n\n${THEN}`,
      ids: (notes) => [notes[1]?.id ?? ''],
    },
    {
      name: 'hands a wake note over verbatim, with nothing around it',
      notes: () => [agent('waiting'), note('system', 'event', WAKE)],
      text: WAKE,
      boardIds: (notes) => [notes[1]?.id ?? ''],
    },
    {
      name: 'hands a watch note over verbatim, before the owner words',
      notes: () => [agent('waiting'), note('system', 'event', WATCH), owner('go on')],
      text: `${WATCH}\n\n${REPLY}\n\ngo on\n\n${THEN}`,
      ids: (notes) => [notes[2]?.id ?? ''],
      boardIds: (notes) => [notes[1]?.id ?? ''],
    },
    {
      name: 'ignores an unreadable failure note',
      notes: () => [agent('done'), note('system', 'event', null), owner('Use tabs')],
      text: `${REPLY}\n\nUse tabs\n\n${THEN}`,
      ids: (notes) => [notes[2]?.id ?? ''],
    },
    {
      name: 'takes only the notes after the last agent note',
      notes: () => [owner('old'), agent('first'), owner('newer'), agent('second'), owner('newest')],
      text: `${REPLY}\n\nnewest\n\n${THEN}`,
      ids: (notes) => [notes[4]?.id ?? ''],
    },
    {
      name: 'uses the dismissed lead when a comment follows an open question',
      notes: () => [note('agent', 'question', 'which?'), owner('Skip that')],
      text: `${DISMISSED}\n\nSkip that\n\n${THEN}`,
      ids: (notes) => [notes[1]?.id ?? ''],
    },
  ];

  for (const entry of cases) {
    it(`[cli-101] ${entry.name}`, () => {
      const notes = entry.notes();
      expect(resumePrompt(TASK, notes)).toEqual({
        text: entry.text,
        noteIds: entry.ids?.(notes) ?? [],
        boardNoteIds: entry.boardIds?.(notes) ?? [],
        unreadable: false,
      });
    });
  }

  it('[cli-101] an unreadable owner note makes the prompt unreadable', () => {
    expect(resumePrompt(TASK, [agent('done'), owner(null)]).unreadable).toBe(true);
  });

  it('[cli-101] an unreadable note the owner already received does not', () => {
    expect(
      resumePrompt(TASK, [agent('done'), owner(null, { deliveredAt: 'then' })]).unreadable,
    ).toBe(false);
  });
});

describe('the prompt of a fresh run', () => {
  const POINTER = `Earlier notes are on the thread: run \`rumo show ${TASK}\` to read them.`;
  const LEAD = `The user wrote on task ${TASK} since its last run:`;

  it('[cli-102] is the input alone when the thread has no owner or agent note', () => {
    expect(freshPrompt(TASK, 'do it', [])).toEqual({
      text: 'do it',
      noteIds: [],
      boardNoteIds: [],
      unreadable: false,
    });
    expect(
      freshPrompt(TASK, 'do it', [note('system', 'event', WAKE), note('server', 'event', 'x')]),
    ).toMatchObject({ text: 'do it', noteIds: [] });
  });

  it('[cli-102] adds the owner notes after the last agent note, delivered ones included, and the pointer', () => {
    const notes = [
      owner('first'),
      agent('answered'),
      owner('Try the other library', { deliveredAt: 'then' }),
      note('user', 'answer', '1. Yes'),
    ];
    expect(freshPrompt(TASK, 'do it', notes)).toEqual({
      text: `do it\n\n${LEAD}\n\nTry the other library\n\nAnswers:\n1. Yes\n\n${POINTER}`,
      noteIds: [notes[2]?.id, notes[3]?.id],
      boardNoteIds: [],
      unreadable: false,
    });
  });

  it('[cli-102] adds only the pointer when the owner wrote nothing since the agent spoke', () => {
    expect(freshPrompt(TASK, 'do it', [owner('first'), agent('answered')]).text).toBe(
      `do it\n\n${POINTER}`,
    );
  });

  it('[cli-102] adds the owner notes without the pointer when no agent has spoken', () => {
    expect(freshPrompt(TASK, 'do it', [owner('context')]).text).toBe(`do it\n\n${LEAD}\n\ncontext`);
  });

  it('[cli-102] is unreadable when an owner note cannot be read', () => {
    expect(freshPrompt(TASK, 'do it', [agent('a'), owner(null)]).unreadable).toBe(true);
  });
});
