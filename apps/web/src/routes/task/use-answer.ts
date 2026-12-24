import { useCallback, useEffect, useRef, useState } from 'react';

import { useDraftStore } from '../../drafts/index.js';
import type { DraftStore } from '../../storage/index.js';
import type { OpenQuestion } from './action-model.js';
import { answerDraftName } from './compose.js';
import {
  canSubmit,
  restoreAnswerDraft,
  serializeAnswerDraft,
  toAnswers,
  togglePick,
  typeOther,
  type Answer,
  type Choice,
  type Question,
} from './question-model.js';

export interface Submission {
  readonly questions: readonly Question[];
  readonly answers: readonly Answer[];
  readonly note: string;
}

export interface AnswerState {
  readonly noteId: string;
  readonly questions: readonly Question[];
  readonly choices: readonly Choice[];
  readonly changed: boolean;
  pick(index: number, label: string): void;
  other(index: number, text: string): void;
  showChanged(): void;
  read(noteId: string, note: string): Submission | null;
  clear(): void;
}

interface Held {
  readonly noteId: string;
  readonly source: string;
  readonly questions: readonly Question[];
  readonly choices: readonly Choice[];
}

interface Asked {
  readonly noteId: string;
  readonly source: string;
  readonly questions: readonly Question[];
}

const askedOf = (question: OpenQuestion | null): Asked | null =>
  question === null || question.questions === null
    ? null
    : { noteId: question.noteId, source: question.source, questions: question.questions };

const hold = (taskId: string, asked: Asked, drafts: DraftStore | null): Held => ({
  ...asked,
  choices: restoreAnswerDraft(
    asked.questions,
    drafts?.read(answerDraftName(taskId, asked.noteId), asked.source) ?? null,
  ).choices,
});

export function useAnswer(taskId: string, question: OpenQuestion | null): AnswerState | null {
  const drafts = useDraftStore();
  const asked = askedOf(question);
  const [held, setHeld] = useState<Held | null>(null);
  if (asked !== null && held?.noteId !== asked.noteId) setHeld(hold(taskId, asked, drafts));
  const current = asked !== null && held?.noteId === asked.noteId ? held : null;
  const changed = current !== null && current.source !== asked?.source;

  useEffect(() => {
    if (held === null) return;
    const name = answerDraftName(taskId, held.noteId);
    const serialized = serializeAnswerDraft(held.choices, '');
    if (serialized === '') drafts?.clear(name);
    else drafts?.write(name, serialized, held.source);
  }, [drafts, taskId, held]);

  const latest = useRef<{ held: Held; changed: boolean } | null>(null);
  latest.current = current === null ? null : { held: current, changed };
  useEffect(
    () => () => {
      latest.current = null;
    },
    [],
  );

  const read = useCallback((noteId: string, note: string): Submission | null => {
    const now = latest.current;
    if (now === null || now.changed || now.held.noteId !== noteId) return null;
    const { questions, choices } = now.held;
    return canSubmit(questions, choices, note)
      ? { questions, answers: toAnswers(choices), note }
      : null;
  }, []);

  if (current === null || asked === null) return null;

  const update = (index: number, change: (question: Question, choice: Choice) => Choice): void =>
    setHeld((state) =>
      state === null
        ? state
        : {
            ...state,
            choices: state.choices.map((choice, at) => {
              const on = state.questions[at];
              return at === index && on !== undefined ? change(on, choice) : choice;
            }),
          },
    );

  return {
    noteId: current.noteId,
    questions: current.questions,
    choices: current.choices,
    changed,
    pick: (index, label) => update(index, (on, choice) => togglePick(on, choice, label)),
    other: (index, text) => update(index, (on, choice) => typeOther(on, choice, text)),
    showChanged: () => setHeld(hold(taskId, asked, drafts)),
    read,
    clear: () => drafts?.clear(answerDraftName(taskId, current.noteId)),
  };
}
