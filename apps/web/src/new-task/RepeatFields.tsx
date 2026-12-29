import { NativeSelect, Textarea, TextInput } from '@mantine/core';
import type { ReactNode } from 'react';

import type { Option } from './new-task-data.js';
import {
  INTERVAL_UNITS,
  REPEAT_KINDS,
  timezoneChoices,
  type FormProblems,
  type IntervalUnit,
  type NewTaskForm,
  type RepeatKind,
} from './new-task-model.js';

const REPEAT_LABELS: Record<RepeatKind, string> = {
  interval: 'Every interval',
  crons: 'Cron schedule',
  after: 'After another schedule',
};

export function RepeatFields(props: {
  readonly form: NewTaskForm;
  readonly problems: FormProblems;
  readonly schedules: readonly Option[];
  readonly onChange: (change: Partial<NewTaskForm>) => void;
}): ReactNode {
  const { form, problems, schedules, onChange } = props;
  const kinds = REPEAT_KINDS.filter((kind) => kind !== 'after' || schedules.length > 0);
  return (
    <div className="rumo-repeat" role="group" aria-label="Repeating">
      <NativeSelect
        label="Repeat"
        value={form.repeat}
        data={kinds.map((kind) => ({ value: kind, label: REPEAT_LABELS[kind] }))}
        onChange={(event) => onChange({ repeat: event.currentTarget.value as RepeatKind })}
      />
      {form.repeat === 'interval' ? (
        <>
          <TextInput
            label="Every"
            inputMode="numeric"
            value={form.every}
            error={problems.every}
            onChange={(event) => onChange({ every: event.currentTarget.value })}
          />
          <NativeSelect
            label="Unit"
            value={form.everyUnit}
            data={Object.keys(INTERVAL_UNITS)}
            onChange={(event) => onChange({ everyUnit: event.currentTarget.value as IntervalUnit })}
          />
        </>
      ) : null}
      {form.repeat === 'crons' ? (
        <>
          <Textarea
            label="Crons"
            description="One per line"
            className="rumo-repeat-crons"
            autosize
            minRows={1}
            value={form.crons}
            error={problems.crons}
            onChange={(event) => onChange({ crons: event.currentTarget.value })}
          />
          <NativeSelect
            label="Timezone"
            value={form.timezone}
            error={problems.timezone}
            data={timezoneChoices(form.timezone)}
            onChange={(event) => onChange({ timezone: event.currentTarget.value })}
          />
        </>
      ) : null}
      {form.repeat === 'after' ? (
        <>
          <NativeSelect
            label="Run after"
            value={form.afterId}
            error={problems.afterId}
            data={[
              { value: '', label: 'Pick a schedule' },
              ...schedules.map((schedule) => ({ value: schedule.id, label: schedule.label })),
            ]}
            onChange={(event) => onChange({ afterId: event.currentTarget.value })}
          />
          <TextInput
            label="Delay (minutes)"
            inputMode="numeric"
            value={form.afterDelay}
            error={problems.afterDelay}
            onChange={(event) => onChange({ afterDelay: event.currentTarget.value })}
          />
        </>
      ) : null}
      <TextInput
        label="Runs"
        description="Stop after this many runs"
        inputMode="numeric"
        value={form.runs}
        error={problems.runs}
        onChange={(event) => onChange({ runs: event.currentTarget.value })}
      />
      {form.repeat === 'after' ? null : (
        <TextInput
          label="First run (optional)"
          type="datetime-local"
          value={form.startAt}
          error={problems.startAt}
          onChange={(event) => onChange({ startAt: event.currentTarget.value })}
        />
      )}
      <TextInput
        label="At most"
        description="Runs at the same time"
        inputMode="numeric"
        value={form.atMost}
        error={problems.atMost}
        onChange={(event) => onChange({ atMost: event.currentTarget.value })}
      />
    </div>
  );
}
