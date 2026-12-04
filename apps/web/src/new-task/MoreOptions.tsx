import { EFFORTS, MODEL_ALIASES } from '@rumo/contract';
import { NativeSelect, Switch, TagsInput } from '@mantine/core';
import { useId, useState, type ReactNode } from 'react';

import { CaretDown, CaretRight, Cpu, SlidersHorizontal, Tag } from '../components/icons.js';
import type { NewTaskOptions } from './new-task-data.js';
import {
  moreOptionsOpen,
  moreOptionsSummary,
  splitLabels,
  titled,
  type FormProblems,
  type NewTaskForm,
} from './new-task-model.js';
import { AgentPicker, LanePicker } from './pickers.js';

const ICON = 'var(--rumo-icon-md)';

export function MoreOptions(props: {
  readonly form: NewTaskForm;
  readonly problems: FormProblems;
  readonly options: NewTaskOptions;
  readonly pinnedMachine: string | null;
  readonly onChange: (change: Partial<NewTaskForm>) => void;
}): ReactNode {
  const { form, problems, options, pinnedMachine, onChange } = props;
  const [chosen, setChosen] = useState(() => moreOptionsOpen(form, problems));
  const panelId = useId();
  const forced = problems.lane !== undefined || problems.agent !== undefined;
  const open = chosen || forced;
  const labels = splitLabels(form.labels);
  const Caret = open ? CaretDown : CaretRight;

  return (
    <section className="rumo-more" aria-label="More options">
      <button
        type="button"
        className="rumo-more-head"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setChosen(!open)}
      >
        <SlidersHorizontal size={ICON} weight="bold" aria-hidden="true" />
        More options
        <Caret size={ICON} weight="bold" aria-hidden="true" />
      </button>
      {open ? null : (
        <div className="rumo-more-summary">
          {labels.map((label) => (
            <span key={label} className="rumo-chip">
              <Tag size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
              {label}
            </span>
          ))}
          <span className="rumo-more-text">{moreOptionsSummary(form)}</span>
        </div>
      )}
      {open ? (
        <div id={panelId} className="rumo-more-groups">
          <fieldset>
            <legend>
              <Cpu size={ICON} weight="bold" aria-hidden="true" />
              How it runs
            </legend>
            <div className="rumo-more-grid">
              <NativeSelect
                label="Model"
                value={form.model}
                data={[
                  { value: '', label: 'Default' },
                  ...MODEL_ALIASES.map((model) => ({ value: model.value, label: model.label })),
                ]}
                onChange={(event) => onChange({ model: event.currentTarget.value })}
              />
              <NativeSelect
                label="Effort"
                value={form.effort}
                data={[
                  { value: '', label: 'Default' },
                  ...EFFORTS.map((effort) => ({ value: effort, label: titled(effort) })),
                ]}
                onChange={(event) =>
                  onChange({ effort: event.currentTarget.value as NewTaskForm['effort'] })
                }
              />
              <AgentPicker
                agents={options.agents}
                value={form.agent}
                error={problems.agent}
                onChange={(agent) => onChange({ agent })}
              />
              <LanePicker
                lanesByMachine={options.lanesByMachine}
                pinned={pinnedMachine}
                value={form.lane}
                error={problems.lane}
                onChange={(lane) => onChange({ lane })}
              />
              <div className="rumo-switch-field">
                <span className="rumo-field-label" id={`${panelId}-auto-done`}>
                  Auto-done
                </span>
                <Switch
                  aria-labelledby={`${panelId}-auto-done`}
                  label="Agent may mark it done"
                  checked={form.autoDone}
                  onChange={(event) => onChange({ autoDone: event.currentTarget.checked })}
                />
              </div>
            </div>
          </fieldset>
          <fieldset>
            <legend>
              <Tag size={ICON} weight="bold" aria-hidden="true" />
              Organise
            </legend>
            <TagsInput
              label="Labels"
              placeholder={labels.length === 0 ? 'Add a label, Enter to keep it' : undefined}
              value={labels}
              onChange={(next) => onChange({ labels: next.join(', ') })}
            />
          </fieldset>
        </div>
      ) : null}
    </section>
  );
}
