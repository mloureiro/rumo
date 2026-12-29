import type { UiTaskCreate } from '@rumo/contract';
import { useEffect, useRef, useState } from 'react';

import { createFailureSentence, failureKindOf } from '../components/request-failure.js';
import { useFailure } from '../components/use-failure.js';
import { useCreateAttempt, useDraftStore } from '../drafts/index.js';
import type { NewTaskOptions } from './new-task-data.js';
import { settleCreate } from './settle-create.js';

const OUTDATED =
  'An earlier try already created this task, maybe without your latest changes. ' +
  'Create task again adds a second one.';

export function useCreateTask(props: {
  readonly draftName: string;
  readonly create: NewTaskOptions['create'];
  readonly clearDraft: () => void;
  readonly onDone: () => void;
}) {
  const { draftName, create, clearDraft, onDone } = props;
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
    build: (id: string) => Promise<UiTaskCreate>,
    onSent: () => void,
  ): Promise<void> => {
    setSubmitting(true);
    clear();
    const retried = attempts.current() !== null;
    const attempt = attempts.begin();
    const readDraft = (): string | null => drafts?.read(draftName) ?? null;
    const sentDraft = readDraft();
    try {
      const request = await build(attempt.id);
      const answer = await create(request);
      const latest = attempts.current() ?? attempt;
      const outdated = settleCreate(request, answer, latest) === 'outdated';
      // A dialog closed meanwhile keeps the attempt, so that the next try says it.
      if (outdated && shown.current) {
        attempts.end();
        report(OUTDATED);
      }
      if (!outdated) {
        const editedSinceSent = readDraft() !== sentDraft || (!attempt.edited && latest.edited);
        onSent();
        if (!editedSinceSent) {
          attempts.end();
          clearDraft();
        }
        if (shown.current) onDone();
      }
    } catch (cause) {
      // An older server refuses a repeated id for ever, so the next try needs a new one.
      if (retried && failureKindOf(cause) === 'conflict') attempts.end();
      report(createFailureSentence('task', 'The task could not be created.', cause, retried));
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
