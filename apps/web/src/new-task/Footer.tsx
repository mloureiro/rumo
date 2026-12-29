import { Button } from '@mantine/core';
import { useId, type ReactNode } from 'react';

import { describedBy } from '../components/described-by.js';
import { FormFailure } from '../components/FormFailure.js';
import { CircleDashed, Clock, Lightning, Play } from '../components/icons.js';
import { submitKeys } from '../components/platform.js';
import { SilentReason } from '../components/SilentReason.js';
import { useNow } from '../time/clock.js';
import {
  whenSentence,
  type FormProblems,
  type NewTaskForm,
  type WhenKind,
} from './new-task-model.js';
import { WhenRow } from './WhenRow.js';

const WHEN_ICONS = {
  now: Play,
  backlog: CircleDashed,
  later: Clock,
  repeating: Lightning,
} as const satisfies Record<WhenKind, unknown>;

export function Footer(props: {
  readonly phone: boolean;
  readonly form: NewTaskForm;
  readonly problems: FormProblems;
  readonly waitsFor: number;
  readonly reason: string | null;
  readonly silent: string | null;
  readonly submitting: boolean;
  readonly failure: string | null;
  readonly onChange: (change: Partial<NewTaskForm>) => void;
  readonly onCancel: () => void;
}): ReactNode {
  const { phone, form, reason, silent } = props;
  const reasonId = useId();
  const silentId = useId();
  const sentence = whenSentence(form, props.waitsFor, useNow());
  const Icon = WHEN_ICONS[form.when];
  return (
    <div className="rumo-new-task-foot">
      <WhenRow
        form={form}
        problem={form.when === 'later' ? props.problems.startAt : undefined}
        reasonId={reasonId}
        onChange={props.onChange}
      />
      <div className="rumo-new-task-actions">
        <p className="rumo-when-sentence">
          {sentence === null ? null : (
            <>
              <Icon size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
              <span>{sentence}</span>
            </>
          )}
        </p>
        {reason === null ? null : (
          <span id={reasonId} className="rumo-new-task-reason">
            {reason}
          </span>
        )}
        {phone ? null : (
          <Button variant="subtle" color="var(--rumo-text-strong)" onClick={props.onCancel}>
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          disabled={reason !== null || silent !== null || props.submitting}
          loading={props.submitting}
          aria-describedby={describedBy(
            reason === null ? null : reasonId,
            silent === null ? null : silentId,
          )}
          rightSection={
            phone ? undefined : (
              <kbd className="rumo-new-task-keys" aria-hidden="true">
                {submitKeys().join('')}
              </kbd>
            )
          }
        >
          Create task
        </Button>
      </div>
      <FormFailure reason={props.failure} />
      <SilentReason id={silentId} reason={silent} />
    </div>
  );
}
