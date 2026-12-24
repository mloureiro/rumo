import { Button, Checkbox, Kbd, Radio, Textarea } from '@mantine/core';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { Info, PaperPlaneRight, Plus, X } from '../../components/icons.js';
import { usePhone } from '../../components/index.js';
import { useDraftStore } from '../../drafts/index.js';
import { BoardAlert } from '../board/index.js';
import {
  missingAnswerText,
  restoreAnswerDraft,
  serializeAnswerDraft,
  toAnswers,
  togglePick,
  typeOther,
  unansweredIndexes,
  type Answer,
  type Choice,
  type Question,
} from './question-model.js';
import { isSubmitKey } from '../../components/platform.js';
import { PanelBody, PanelFoot } from './PinnedPanel.js';
import { SendHint } from './submit-key.js';

const ICON = 'var(--rumo-icon-md)';

const NUMBER_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) &&
  !(target instanceof HTMLInputElement && ['radio', 'checkbox'].includes(target.type));

const overlayOpen = (): boolean => document.querySelector('[role="dialog"]') !== null;

export interface Submission {
  readonly questions: readonly Question[];
  readonly answers: readonly Answer[];
  readonly note: string;
}

interface QuestionFormProps {
  readonly noteId: string;
  readonly questions: readonly Question[];
  readonly source: string;
  readonly draftName: string;
  readonly handover: string;
  readonly focusNote: boolean;
  readonly busy: boolean;
  readonly onSubmit: (read: () => Submission | null) => void;
  readonly onDismiss: () => void;
}

function Changed(props: {
  readonly onShow: () => void;
  readonly onDismiss: () => void;
  readonly busy: boolean;
}): ReactNode {
  return (
    <>
      <PanelBody>
        <BoardAlert tone="warn" title="The question changed">
          The server now serves other questions under the one you were answering. An agent&apos;s
          question is never edited, so the server may be misleading you. Your picks were dropped and
          nothing was sent. Read the changed questions carefully before you answer, or leave the
          task alone.
        </BoardAlert>
      </PanelBody>
      <PanelFoot>
        <div className="rumo-task-actions">
          <div className="rumo-task-actions-end">
            <Button
              variant="default"
              leftSection={<X size={ICON} weight="bold" aria-hidden="true" />}
              onClick={props.onDismiss}
              disabled={props.busy}
            >
              Dismiss
            </Button>
            <Button variant="default" onClick={props.onShow}>
              Show the changed questions
            </Button>
          </div>
        </div>
      </PanelFoot>
    </>
  );
}

function Fields(props: QuestionFormProps): ReactNode {
  const { questions, busy } = props;
  const drafts = useDraftStore();
  const [restored] = useState(() =>
    restoreAnswerDraft(questions, drafts?.read(props.draftName, props.source) ?? null),
  );
  const [choices, setChoices] = useState<readonly Choice[]>(restored.choices);
  const [note, setNote] = useState(props.handover === '' ? (restored.note ?? '') : props.handover);
  const [active, setActive] = useState(0);
  const phone = usePhone();
  const formId = useId();
  const [noteOpen, setNoteOpen] = useState(false);
  const noteShown = noteOpen || note !== '';
  const noteField = useRef<HTMLTextAreaElement>(null);
  const missing = unansweredIndexes(questions, choices);
  const ready = missing.length === 0;

  useEffect(() => {
    if (noteOpen) noteField.current?.focus();
  }, [noteOpen]);

  useEffect(() => {
    if (props.focusNote) {
      const field = noteField.current;
      field?.focus();
      field?.setSelectionRange(field.value.length, field.value.length);
    }
  }, [props.focusNote]);

  useEffect(() => {
    const serialized = serializeAnswerDraft(choices, note);
    if (serialized === '') drafts?.clear(props.draftName);
    else drafts?.write(props.draftName, serialized, props.source);
  }, [drafts, props.draftName, props.source, choices, note]);

  const update = (index: number, change: (current: Choice) => Choice): void =>
    setChoices((all) => all.map((choice, at) => (at === index ? change(choice) : choice)));

  const pick = (index: number, label: string): void => {
    const question = questions[index];
    if (question === undefined) return;
    setActive(index);
    update(index, (current) => togglePick(question, current, label));
    if (!question.multiSelect && index < questions.length - 1) setActive(index + 1);
  };

  const onScreen = useRef<Submission | null>(null);
  useEffect(() => {
    onScreen.current = ready ? { questions, answers: toAnswers(choices), note } : null;
    return () => {
      onScreen.current = null;
    };
  });

  const submit = (): void => {
    if (ready && !busy) props.onSubmit(() => onScreen.current);
  };

  const latest = useRef({ pick, submit, active });
  latest.current = { pick, submit, active };
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (overlayOpen() || event.defaultPrevented) return;
      const { pick: choose, submit: send, active: at } = latest.current;
      if (isSubmitKey(event)) {
        event.preventDefault();
        send();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      const position = NUMBER_KEYS.indexOf(event.key);
      const option = position === -1 ? undefined : questions[at]?.options[position];
      if (option !== undefined) {
        event.preventDefault();
        choose(at, option.label);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [questions]);

  return (
    <form
      className="rumo-task-question rumo-task-panel-form"
      aria-label="Question"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <PanelBody>
        {questions.map((question, index) => {
          const choice = choices[index] ?? { picks: [], other: '' };
          const Control = question.multiSelect ? Checkbox : Radio;
          const titleId = `${formId}-${index}`;
          return (
            <div
              key={index}
              role="group"
              aria-labelledby={titleId}
              className="rumo-task-question-block"
              onFocusCapture={() => setActive(index)}
              onPointerDown={() => setActive(index)}
            >
              <div className="rumo-task-question-head">
                <h2 id={titleId} className="rumo-task-question-title">
                  {question.question}
                </h2>
                {question.header === '' ? null : (
                  <span className="rumo-task-question-tag">{question.header}</span>
                )}
              </div>
              <div className="rumo-task-options">
                {question.options.map((option, at) => (
                  <Control
                    key={option.label}
                    name={`question-${index}`}
                    classNames={{
                      root: 'rumo-task-option-row',
                      body: 'rumo-task-option-body',
                      labelWrapper: 'rumo-task-option-wrapper',
                      label: 'rumo-task-option-label',
                    }}
                    checked={choice.picks.includes(option.label)}
                    onChange={() => pick(index, option.label)}
                    onClick={
                      !question.multiSelect && choice.picks.includes(option.label)
                        ? () => pick(index, option.label)
                        : undefined
                    }
                    label={
                      <>
                        <span className="rumo-task-option-main">
                          <span className="rumo-task-option-name">
                            {option.label}
                            {option.recommended ? (
                              <span className="rumo-task-recommended">Recommended</span>
                            ) : null}
                          </span>
                          {option.description === null ? null : (
                            <span className="rumo-task-option-description">
                              {option.description}
                            </span>
                          )}
                        </span>
                        {active === index && at < NUMBER_KEYS.length ? (
                          <Kbd size="xs">{at + 1}</Kbd>
                        ) : null}
                      </>
                    }
                  />
                ))}
                <div className="rumo-task-option-other">
                  <Textarea
                    aria-label="Other"
                    size="xs"
                    autosize
                    minRows={1}
                    placeholder={
                      question.multiSelect || choice.picks.length === 0
                        ? 'Other…'
                        : 'Other… (replaces your choice)'
                    }
                    value={choice.other}
                    onChange={(event) => {
                      const other = event.currentTarget.value;
                      update(index, (current) => typeOther(question, current, other));
                    }}
                  />
                </div>
              </div>
            </div>
          );
        })}
        {noteShown ? (
          <Textarea
            ref={noteField}
            aria-label="Note"
            autosize
            minRows={2}
            maxRows={8}
            placeholder="Anything else the agent should know (optional)"
            value={note}
            onChange={(event) => setNote(event.currentTarget.value)}
          />
        ) : null}
      </PanelBody>
      <PanelFoot>
        <div className="rumo-task-actions" data-stack="">
          <div className="rumo-task-actions-start">
            <button
              type="button"
              className="rumo-task-text-action"
              aria-expanded={noteShown}
              onClick={() => {
                if (note === '') setNoteOpen(!noteOpen);
              }}
            >
              <Plus size={ICON} weight="bold" aria-hidden="true" />
              Add a note for the agent
            </button>
            {phone ? null : (
              <>
                <span className="rumo-task-hint">Number keys pick an option.</span>
                {ready ? <SendHint /> : null}
              </>
            )}
            {ready ? null : (
              <span className="rumo-task-hint" role="status">
                <Info size={ICON} weight="bold" aria-hidden="true" />
                {missingAnswerText(questions.length, missing)}
              </span>
            )}
          </div>
          <div className="rumo-task-actions-end">
            <Button
              type="button"
              variant="subtle"
              color="var(--rumo-text)"
              leftSection={<X size={ICON} weight="bold" aria-hidden="true" />}
              onClick={props.onDismiss}
              disabled={busy}
            >
              Dismiss
            </Button>
            <Button
              type="submit"
              variant="filled"
              className="rumo-task-primary"
              leftSection={<PaperPlaneRight size={ICON} weight="bold" aria-hidden="true" />}
              disabled={!ready || busy}
            >
              Submit answer
            </Button>
          </div>
        </div>
      </PanelFoot>
    </form>
  );
}

export function QuestionForm(props: QuestionFormProps): ReactNode {
  const [shown, setShown] = useState(props.source);
  const [round, setRound] = useState(0);
  if (shown !== props.source) {
    return (
      <Changed
        busy={props.busy}
        onDismiss={props.onDismiss}
        onShow={() => {
          setShown(props.source);
          setRound((current) => current + 1);
        }}
      />
    );
  }
  return <Fields key={round} {...props} />;
}
