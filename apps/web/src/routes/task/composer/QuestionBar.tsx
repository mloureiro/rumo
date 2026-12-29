import { useEffect, useRef, type ReactNode } from 'react';

import type { AnswerState } from '../use-answer.js';
import { questionCardId } from '../question-model.js';

export function QuestionBar(props: {
  readonly answer: AnswerState;
  readonly onShowCard: (cardId: string) => void;
}): ReactNode {
  const { noteId, questions, choices } = props.answer;
  const chips = questions.map((_, index) => {
    const choice = choices[index] ?? { picks: [], other: '' };
    return [...choice.picks, choice.other.trim()].filter((part) => part !== '').join(', ');
  });
  const firstEmpty = chips.indexOf('');
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const row = list.current;
    const chip = row?.children[firstEmpty];
    if (row === null || chip === undefined) return;
    if (row.closest('.rumo-list-answer') === null) {
      chip.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }
    // scrollIntoView would move the List too.
    const shown = row.getBoundingClientRect();
    const wanted = chip.getBoundingClientRect();
    if (wanted.left < shown.left) row.scrollLeft -= shown.left - wanted.left;
    else if (wanted.right > shown.right) {
      row.scrollLeft += Math.min(wanted.right - shown.right, wanted.left - shown.left);
    }
  }, [firstEmpty]);
  return (
    <ul ref={list} className="rumo-composer-chips" aria-label="Your answers">
      {questions.map((question, index) => {
        const given = chips[index] ?? '';
        return (
          <li key={index}>
            <button
              type="button"
              className="rumo-composer-chip"
              data-empty={given === '' ? '' : undefined}
              onClick={() => props.onShowCard(questionCardId(noteId, index))}
            >
              <span className="rumo-composer-chip-name">
                {question.header === '' ? `Question ${index + 1}` : question.header}
                <span className="rumo-task-hidden">:</span>
              </span>{' '}
              <span className="rumo-composer-chip-value">
                {given === '' ? 'Not answered' : given}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
