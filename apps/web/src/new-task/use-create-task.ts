import type { UiTask } from '@rumo/contract';
import { useEffect, useRef, useState } from 'react';

import { createFailureSentence, failureKindOf } from '../components/request-failure.js';
import { useFailure } from '../components/use-failure.js';
import { useCreateAttempt, useDraftStore } from '../drafts/index.js';
import { settleCreate } from './settle-create.js';

const SUBMIT_LABELS = { task: 'Create task', fork: 'Fork' } as const;

export interface SentCreate {
  readonly sent: { readonly title: string };
  readonly answer: Pick<UiTask, 'title'> | null;
}

export function useCreateTask(props: {
  readonly noun: keyof typeof SUBMIT_LABELS;
  readonly draftName: string;
  readonly draftParts?: readonly string[];
  readonly draftBase?: string;
  readonly clearDraft: () => void;
  readonly onDone: () => void;
}) {
  const { noun, draftName, draftParts = [draftName], draftBase, clearDraft, onDone } = props;
  const attempts = useCreateAttempt(draftName);
  const drafts = useDraftStore();
  const { failure, report, clear } = useFailure();
  const [submitting, setSubmitting] = useState(false);
  const shown = useRef(false);

  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const submit = async (
    send: (id: string) => Promise<SentCreate>,
    onSent?: () => void,
  ): Promise<void> => {
    setSubmitting(true);
    clear();
    const retried = attempts.current() !== null;
    const attempt = attempts.begin();
    // Reading a draft under another base than it was written with removes it.
    const readDraft = (): string =>
      JSON.stringify(draftParts.map((part) => drafts?.read(part, draftBase)));
    const sentDraft = readDraft();
    try {
      const { sent, answer } = await send(attempt.id);
      const latest = attempts.current() ?? attempt;
      const outdated = settleCreate(sent, answer, latest) === 'outdated';
      // A dialog closed meanwhile keeps the attempt, so that the next try says it.
      if (outdated && shown.current) {
        attempts.end();
        report(
          `An earlier try already created this ${noun}, maybe without your latest changes. ` +
            `${SUBMIT_LABELS[noun]} again adds a second one.`,
        );
      }
      if (!outdated) {
        const editedSinceSent = readDraft() !== sentDraft || (!attempt.edited && latest.edited);
        onSent?.();
        if (!editedSinceSent) {
          attempts.end();
          clearDraft();
        }
        if (shown.current) onDone();
      }
    } catch (cause) {
      // An older server refuses a repeated id for ever, so the next try needs a new one.
      if (retried && failureKindOf(cause) === 'conflict') attempts.end();
      report(createFailureSentence(noun, `The ${noun} could not be created.`, cause, retried));
    }
    setSubmitting(false);
  };

  return {
    submitting,
    failure: failure?.sentence ?? null,
    clearFailure: clear,
    editDraft: attempts.edit,
    emptyDraft: attempts.end,
    submit,
  };
}
