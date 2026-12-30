import { TextInput } from '@mantine/core';
import { useId, type ReactNode } from 'react';

import { useNow } from '../time/clock.js';
import {
  WHEN_KINDS,
  WHEN_LABELS,
  withWhen,
  type NewTaskForm,
  type WhenKind,
} from './new-task-model.js';
import { Segments, type Segment } from './Segments.js';

const WHEN_SEGMENTS: readonly Segment<WhenKind>[] = WHEN_KINDS.map((kind) => ({
  value: kind,
  label: WHEN_LABELS[kind],
}));

export function WhenRow(props: {
  readonly form: NewTaskForm;
  readonly problem: string | undefined;
  readonly reasonId: string;
  readonly onChange: (change: Partial<NewTaskForm>) => void;
}): ReactNode {
  const { form, problem, reasonId, onChange } = props;
  const startId = useId();
  const now = useNow();
  return (
    <div className="rumo-when">
      <span className="rumo-overline" aria-hidden="true">
        When
      </span>
      <Segments
        label="When"
        value={form.when}
        options={WHEN_SEGMENTS}
        onChange={(when) => onChange(withWhen(form, when, now))}
      />
      {form.when === 'later' ? (
        <div className="rumo-when-start">
          <label htmlFor={startId}>Start at</label>
          <TextInput
            id={startId}
            type="datetime-local"
            value={form.startAt}
            error={problem !== undefined}
            aria-describedby={problem === undefined ? undefined : reasonId}
            onChange={(event) => onChange({ startAt: event.currentTarget.value })}
          />
        </div>
      ) : null}
    </div>
  );
}
