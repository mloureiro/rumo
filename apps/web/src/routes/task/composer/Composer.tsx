import { VisuallyHidden } from '@mantine/core';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';

import {
  ArrowUUpLeft,
  Check,
  LockSimple,
  PaperPlaneRight,
  Play,
  Stop,
  Warning,
  X,
} from '../../../components/icons.js';
import {
  SilentReason,
  usePhone,
  usePressGuard,
  useSilentReason,
  useViewportInset,
} from '../../../components/index.js';
import type { OfflineMachine } from '../../../components/machines/index.js';
import { isSubmitKey } from '../../../components/platform.js';
import { SAVED_MS } from '../../../components/save-marks.js';
import { useDraft, useDraftStore } from '../../../drafts/index.js';
import type { Skill } from '../../../tasks/catalog-model.js';
import { useNow } from '../../../time/clock.js';
import { parseTime } from '../../../time/format.js';
import { canTakeBack, currentSuggestion, openQuestionOf } from '../action-model.js';
import { replyDraftName } from '../compose.js';
import { canSubmit, missingAnswerText, unansweredIndexes } from '../question-model.js';
import type { TaskActions } from '../task-data.js';
import { unmetOf, type TaskView } from '../task-model.js';
import type { AnswerState } from '../use-answer.js';
import { composerLayout, composerState, type ComposerActionId } from './composer-layout.js';
import { ComposerActions, type ComposerActionSpecs } from './ComposerActions.js';
import { QuestionBar } from './QuestionBar.js';
import { ReplyField } from './ReplyField.js';
import { useMessageAttempt, type MessageIntent } from './use-message-attempt.js';

const ICON = 'var(--rumo-icon-md)';
const FIELD_SHARE = 0.38;
const NEEDS_TEXT = 'Write a message first';
const PROMPT_UNREADABLE = 'The prompt cannot be read here.';
const ALREADY_STOPPING = 'Already stopping';
const REASONS: readonly string[] = [PROMPT_UNREADABLE, ALREADY_STOPPING];

const glyph = (Icon: typeof Stop): ReactNode => (
  <Icon size={ICON} weight="bold" aria-hidden="true" />
);

const overlayOpen = (): boolean => document.querySelector('[role="dialog"]') !== null;

const inScope = (
  scope: RefObject<HTMLElement | null> | null,
  target: EventTarget | null,
): boolean =>
  scope === null || (target instanceof Node && scope.current?.contains(target) === true);

export function Composer(props: {
  readonly view: TaskView;
  readonly actions: TaskActions;
  readonly answer: AnswerState | null;
  readonly skills: readonly Skill[];
  readonly offline: OfflineMachine | null;
  readonly submitWithin: RefObject<HTMLElement | null> | null;
  readonly onStartProposal: () => void;
  readonly onStartAnyway: () => void;
  readonly onShowCard: (cardId: string) => void;
}): ReactNode {
  const { view, actions, answer, skills, submitWithin } = props;
  const { task } = view;
  const now = useNow(10_000);
  const phone = usePhone();
  const inset = useViewportInset();
  const [message, setMessage] = useDraft(replyDraftName(task.id));
  const drafts = useDraftStore();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [tall, setTall] = useState(false);
  const measured = useCallback((next: boolean) => setTall(next), []);
  const written = useRef(message);
  written.current = message;
  const field = useRef<HTMLTextAreaElement>(null);
  const pressedFromField = useRef(false);
  const pressedByKey = useRef(false);
  const [acted, setActed] = useState(0);
  const [cleared, setCleared] = useState(0);
  const pressed = (): void => {
    pressedFromField.current = document.activeElement === field.current;
  };

  useLayoutEffect(() => {
    if (acted === 0) return;
    const active = document.activeElement;
    const lost =
      active === null ||
      active === document.body ||
      active.matches(':disabled') ||
      active.closest('.rumo-composer-actions') !== null;
    if (lost) field.current?.focus({ preventScroll: true });
  }, [acted]);

  // A press on a disabled button still takes focus out of the field.
  const keepFocus = (event: MouseEvent): void => {
    if (event.target instanceof Element && event.target.closest('button:disabled') !== null) {
      event.preventDefault();
    }
  };

  const open = openQuestionOf(view);
  const asked = open === null || open.questions === null ? null : answer;
  const notBefore = parseTime(task.notBefore);
  const state = composerState({
    task,
    question: open === null ? null : asked === null ? 'unreadable' : 'readable',
    blocked: unmetOf(view).length > 0,
    delayed: notBefore !== null && notBefore > now,
  });
  const hasText = message.trim() !== '';
  const layout = composerLayout(state, { phone, hasText, quiet: canTakeBack(task, now) });
  const blocks = usePressGuard([state, phone ? cleared : 0, ...layout.offered].join(' '));

  const activate = (event: MouseEvent): void => {
    if (blocks(event)) event.stopPropagation();
    else pressedByKey.current = event.detail === 0;
  };
  const held = busy || actions.busy;
  const attempts = useMessageAttempt({
    taskId: task.id,
    thread: view.thread,
    held,
    text: message,
    clear: () => {
      setMessage('');
      setCleared((count) => count + 1);
    },
    dismiss: () => {
      if (actions.failure?.unsure === true) actions.dismissFailure();
    },
  });
  const write = (value: string): void => {
    setMessage(value);
    if (value === '') attempts.drop();
  };
  const suggestion = state === 'needsMe' ? currentSuggestion(view) : null;
  const answerable =
    asked !== null && !asked.changed && canSubmit(asked.questions, asked.choices, message);

  const questionOpen = asked !== null;
  useEffect(() => {
    if (!sent || questionOpen) return undefined;
    const timer = setTimeout(() => setSent(false), SAVED_MS);
    return () => clearTimeout(timer);
  }, [sent, questionOpen]);

  const run = async (
    call: (text: string) => Promise<boolean>,
    consumesText = false,
  ): Promise<void> => {
    const text = written.current;
    const refocus =
      !phone ||
      pressedByKey.current ||
      pressedFromField.current ||
      document.activeElement === field.current;
    pressedByKey.current = false;
    pressedFromField.current = false;
    setBusy(true);
    try {
      const done = await call(text);
      if (!done) {
        actions.offerRetry(() => void run(call, consumesText));
        return;
      }
      // A box mounted again since the send has its own text, which only the stored draft shows.
      const stored = drafts?.read(replyDraftName(task.id)) ?? text;
      if (consumesText && written.current === text && stored === text) {
        setMessage('');
        setCleared((count) => count + 1);
      }
      if (refocus) setActed((count) => count + 1);
    } finally {
      setBusy(false);
    }
  };

  const send = (call: (text: string) => Promise<boolean>): void =>
    void run((text) => {
      if (text.trim() !== '') return call(text);
      actions.dismissFailure();
      return Promise.resolve(true);
    }, true);

  const submit = (noteId: string, read: AnswerState['read'], clear: () => void): void =>
    void run(async (text) => {
      const answered = read(noteId, text);
      if (answered === null) {
        actions.dismissFailure();
        return false;
      }
      const delivered = await actions.answer(
        noteId,
        answered.questions,
        answered.answers,
        answered.note,
      );
      if (delivered) {
        clear();
        setSent(true);
      }
      return delivered;
    }, true);

  const missing =
    asked === null || answerable || asked.changed
      ? []
      : unansweredIndexes(asked.questions, asked.choices);
  const unanswered = missing.length === 0 ? null : missingAnswerText(missing);

  const textual = (
    label: string,
    icon: ReactNode | null,
    intent: MessageIntent,
    call: (text: string, noteId: string) => Promise<boolean>,
  ): ComposerActionSpecs[ComposerActionId] => ({
    label,
    icon,
    disabled: !hasText || held,
    ...(hasText ? {} : { title: NEEDS_TEXT }),
    run: () => send(attempts.sending(intent, call)),
  });
  const plain = (
    label: string,
    icon: ReactNode | null,
    call: () => void,
    reason: string | null = null,
  ): ComposerActionSpecs[ComposerActionId] => ({
    label,
    icon,
    disabled: held || reason !== null,
    ...(reason === null ? {} : { title: reason }),
    run: call,
  });
  const command = (call: () => Promise<boolean>) => (): void => void run(call);
  const stopping = state === 'stopping' ? ALREADY_STOPPING : null;
  const stopAndSend = textual('Stop & send', null, 'stop', (text, noteId) =>
    actions.stop(text, noteId),
  );
  const deliver = (label: string): ComposerActionSpecs[ComposerActionId] =>
    textual(label, null, 'deliver', (text, noteId) => actions.reply(text, true, noteId));

  const specs: ComposerActionSpecs = {
    comment: textual('Comment', null, 'comment', (text, noteId) =>
      actions.reply(text, false, noteId),
    ),
    send: textual('Send', glyph(PaperPlaneRight), 'deliver', (text, noteId) =>
      actions.send(text, noteId),
    ),
    sendAndContinue: deliver('Send & continue'),
    reopenAndSend: deliver('Reopen & send'),
    stopAndSend:
      stopping === null ? stopAndSend : { ...stopAndSend, disabled: true, title: stopping },
    stop: plain(
      'Stop',
      glyph(Stop),
      command(() => actions.stop()),
      stopping,
    ),
    takeBack: plain('Take back', glyph(Warning), command(actions.takeBack)),
    markDone: plain('Mark done', glyph(Check), command(actions.done)),
    wakeNow: plain('Wake now', glyph(Play), command(actions.wakeNow)),
    runNow: plain('Run now', glyph(Play), command(actions.runNow)),
    startAnyway: plain('Start anyway', glyph(Play), props.onStartAnyway),
    moveToTodo: plain(
      'Move to Todo',
      null,
      command(() => actions.move('todo')),
      view.prompt === null ? PROMPT_UNREADABLE : null,
    ),
    start: plain('Start', glyph(Play), props.onStartProposal),
    discard: plain(
      'Discard',
      glyph(X),
      command(() => actions.setClosed(true)),
    ),
    reopen: plain(
      'Reopen',
      glyph(ArrowUUpLeft),
      command(() => actions.setClosed(false)),
    ),
    dismiss: plain(
      'Dismiss',
      null,
      command(() => actions.dismiss(asked?.noteId ?? '')),
    ),
    submitAnswer: {
      label: 'Submit answer',
      icon: null,
      disabled: !answerable || held,
      ...(unanswered === null ? {} : { title: unanswered }),
      run: () => {
        if (asked !== null) submit(asked.noteId, asked.read, asked.clear);
      },
    },
  };

  const waiting = layout.primary === 'start' ? layout.sender : layout.primary;
  const silent = useSilentReason(specs[waiting].label);
  const silentId = useId();

  const primary = (): void => {
    const sender = specs[layout.sender];
    if (!sender.disabled && silent === null) sender.run();
  };

  const latest = useRef(primary);
  latest.current = primary;
  useEffect(() => {
    if (!questionOpen) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (overlayOpen() || event.defaultPrevented || !isSubmitKey(event)) return;
      if (!inScope(submitWithin, event.target)) return;
      event.preventDefault();
      pressedByKey.current = true;
      latest.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [questionOpen, submitWithin]);

  const reasons = new Map<string, string[]>();
  for (const id of layout.offered) {
    const { title, label } = specs[id];
    if (title !== undefined && REASONS.includes(title)) {
      reasons.set(title, [...(reasons.get(title) ?? []), label]);
    }
  }

  return (
    <div className="rumo-composer-inner">
      {asked === null || asked.changed ? null : (
        <QuestionBar answer={asked} onShowCard={props.onShowCard} />
      )}
      <div className="rumo-composer-row" data-stacked={phone || tall ? '' : undefined}>
        <div
          className="rumo-composer-field"
          data-panel-body
          onClick={(event) => {
            if (event.target === event.currentTarget) field.current?.focus();
          }}
        >
          <ReplyField
            field={field}
            value={message}
            onChange={write}
            onSubmit={primary}
            onTall={measured}
            placeholder={layout.placeholder}
            title={layout.title}
            suggestion={suggestion}
            skills={skills}
            maxHeight={
              inset.height === null ? '38dvh' : `${Math.floor(inset.height * FIELD_SHARE)}px`
            }
          />
        </div>
        <div
          className="rumo-composer-actions"
          data-panel-foot
          onPointerDown={keepFocus}
          onMouseDown={(event) => {
            if (blocks(event)) event.preventDefault();
          }}
        >
          <ComposerActions
            layout={layout}
            specs={specs}
            silentId={silent === null ? undefined : silentId}
            machine={task.machine}
            phone={phone}
            onPress={pressed}
            onActivate={activate}
          />
        </div>
      </div>
      <SilentReason id={silentId} reason={silent} />
      {suggestion === null || message !== '' || phone ? null : (
        <p className="rumo-composer-note">
          <kbd className="rumo-composer-key">Tab</kbd> accepts the agent&apos;s suggested reply
        </p>
      )}
      {[...reasons].map(([reason, labels]) => (
        <p key={reason} className="rumo-composer-note">
          <LockSimple size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          {labels.join(', ')}: {reason}
        </p>
      ))}
      {unanswered === null ? null : <VisuallyHidden role="status">{unanswered}</VisuallyHidden>}
      {sent && asked === null ? (
        <p className="rumo-composer-note" role="status">
          <Check size={ICON} weight="bold" aria-hidden="true" />
          Answer sent.
        </p>
      ) : null}
    </div>
  );
}
