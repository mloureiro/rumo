import { Button, Checkbox, Radio, Textarea } from '@mantine/core';
import type { KeyboardEvent, ReactNode } from 'react';

import { LockSimple } from '../../components/icons.js';
import { usePhone } from '../../components/index.js';
import { UNREADABLE_QUESTION } from '../board/card-reason.js';
import { BoardAlert } from '../board/index.js';
import { questionCardId } from './question-model.js';
import type { AnswerState } from './use-answer.js';

const NUMBER_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

export const QUESTION_HINT = 'Number keys pick an option';

const isTyping = (target: EventTarget): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) &&
  !(target instanceof HTMLInputElement && ['radio', 'checkbox'].includes(target.type));

function OptionNumber(props: { readonly at: number }): ReactNode {
  return props.at < NUMBER_KEYS.length ? (
    <span className="rumo-task-option-number" aria-hidden="true">
      {props.at + 1}
    </span>
  ) : null;
}

export function QuestionCards(props: {
  readonly answer: AnswerState;
  readonly headed?: boolean;
}): ReactNode {
  const { answer, headed = false } = props;
  const { noteId, questions, choices, changed } = answer;
  const phone = usePhone();

  if (changed) {
    return (
      <div className="rumo-task-question">
        <BoardAlert tone="warn" title="The question changed">
          The server now serves other questions under the one you were answering. An agent&apos;s
          question is never edited, so the server may be misleading you. Your picks were dropped and
          nothing was sent. Read the changed questions carefully before you answer, or leave the
          task alone.
        </BoardAlert>
        <Button variant="default" onClick={answer.showChanged}>
          Show the changed questions
        </Button>
      </div>
    );
  }

  const onKeyDown =
    (index: number) =>
    (event: KeyboardEvent<HTMLDivElement>): void => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      const options = questions[index]?.options ?? [];
      const at = NUMBER_KEYS.indexOf(event.key);
      const option = options[at];
      if (option !== undefined) {
        event.preventDefault();
        answer.pick(index, option.label);
      } else if (at === options.length) {
        event.preventDefault();
        event.currentTarget.querySelector('textarea')?.focus();
      }
    };

  return (
    <div className="rumo-task-question" role="group" aria-label="Question">
      {phone || headed ? null : <p className="rumo-task-question-hint">{QUESTION_HINT}.</p>}
      {questions.map((question, index) => {
        const choice = choices[index] ?? { picks: [], other: '' };
        const Control = question.multiSelect ? Checkbox : Radio;
        const titleId = `${questionCardId(noteId, index)}-title`;
        return (
          <div
            key={index}
            id={questionCardId(noteId, index)}
            role="group"
            aria-labelledby={titleId}
            className="rumo-task-question-block"
            onKeyDown={onKeyDown(index)}
          >
            <div className="rumo-task-question-head">
              {question.header === '' ? null : (
                <span className="rumo-task-question-tag">{question.header}</span>
              )}
              <span className="rumo-task-question-kind">
                {question.multiSelect ? 'Pick any' : 'Pick one'}
              </span>
            </div>
            <h2 id={titleId} className="rumo-task-question-title">
              {question.question}
            </h2>
            <div className="rumo-task-options">
              {question.options.map((option, at) => (
                <Control
                  key={option.label}
                  name={`${noteId}-${index}`}
                  classNames={{
                    root: 'rumo-task-option-row',
                    body: 'rumo-task-option-body',
                    labelWrapper: 'rumo-task-option-wrapper',
                    label: 'rumo-task-option-label',
                  }}
                  checked={choice.picks.includes(option.label)}
                  onChange={() => answer.pick(index, option.label)}
                  onClick={
                    !question.multiSelect && choice.picks.includes(option.label)
                      ? () => answer.pick(index, option.label)
                      : undefined
                  }
                  label={
                    <>
                      <OptionNumber at={at} />
                      <span className="rumo-task-option-main">
                        <span className="rumo-task-option-name">
                          {option.label}
                          {option.recommended ? (
                            <span className="rumo-task-recommended">Recommended</span>
                          ) : null}
                        </span>
                        {option.description === null ? null : (
                          <span className="rumo-task-option-description">{option.description}</span>
                        )}
                      </span>
                    </>
                  }
                />
              ))}
              <label
                className="rumo-task-option-row rumo-task-option-other"
                data-multi={question.multiSelect ? '' : undefined}
                data-picked={choice.other.trim() === '' ? undefined : ''}
              >
                <OptionNumber at={question.options.length} />
                <span className="rumo-task-option-mark" aria-hidden="true" />
                <Textarea
                  aria-label="Other"
                  variant="unstyled"
                  className="rumo-task-option-text"
                  autosize
                  minRows={1}
                  placeholder={
                    question.multiSelect || choice.picks.length === 0
                      ? 'Other…'
                      : 'Other… (replaces your choice)'
                  }
                  value={choice.other}
                  onChange={(event) => answer.other(index, event.currentTarget.value)}
                />
              </label>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function UnreadableQuestion(props: {
  readonly busy: boolean;
  readonly onDismiss: () => void;
  readonly who?: ReactNode;
}): ReactNode {
  return (
    <div className="rumo-task-question-block rumo-task-question-unreadable">
      <div className="rumo-task-question-head">
        <span className="rumo-overline">
          <LockSimple size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          Question
        </span>
        {props.who}
      </div>
      <p>
        <span className="rumo-task-unreadable">{UNREADABLE_QUESTION}</span>
      </p>
      <Button
        variant="filled"
        className="rumo-task-primary"
        title="Drops the question without an answer"
        disabled={props.busy}
        onClick={props.onDismiss}
      >
        Dismiss
      </Button>
    </div>
  );
}
