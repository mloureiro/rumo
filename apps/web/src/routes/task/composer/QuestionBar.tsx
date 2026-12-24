import type { ReactNode } from 'react';

import type { AnswerState } from '../use-answer.js';
import { questionCardId } from '../question-model.js';

export function QuestionBar(props: {
  readonly answer: AnswerState;
  readonly onReveal: () => void;
}): ReactNode {
  const { noteId, questions, choices } = props.answer;
  const goTo = (index: number): void => {
    props.onReveal();
    requestAnimationFrame(() => {
      const card = document.getElementById(questionCardId(noteId, index));
      card?.scrollIntoView({ block: 'nearest' });
      card?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true });
    });
  };
  return (
    <ul className="rumo-composer-chips" aria-label="Your answers">
      {questions.map((question, index) => {
        const choice = choices[index] ?? { picks: [], other: '' };
        const given = [...choice.picks, choice.other.trim()]
          .filter((part) => part !== '')
          .join(', ');
        return (
          <li key={index}>
            <button
              type="button"
              className="rumo-composer-chip"
              data-empty={given === '' ? '' : undefined}
              onClick={() => goTo(index)}
            >
              <span>{question.header === '' ? `Question ${index + 1}` : question.header}:</span>{' '}
              {given === '' ? 'Not answered' : given}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
