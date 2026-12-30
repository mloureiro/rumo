import { Input, NativeSelect, TagsInput } from '@mantine/core';
import { useId, useState, type ReactNode } from 'react';

import {
  DetailPill,
  WaitsForControl,
  type PickerScope,
  type PillAction,
  type PillOption,
  type WaitsChip,
} from '../components/index.js';
import { EntityGlyph } from '../components/IconGlyph.js';
import { CaretDown, CaretRight, Tag } from '../components/icons.js';
import { EpicGlyph, type EpicEntry } from '../epics/index.js';
import { newTaskRunOptions, type RunDefaults } from '../run-defaults/index.js';
import type { NewTaskOptions } from './new-task-data.js';
import {
  MORE_OPTIONS_DEFAULTS,
  moreOptionsOpen,
  moreOptionsSummary,
  splitLabels,
  type FormProblems,
  type NewTaskForm,
} from './new-task-model.js';
import { AutoDoneSwitch } from './AutoDoneSwitch.js';
import { AgentPicker, LanePicker } from './pickers.js';
import { StartsFollowUpsSwitch } from './StartsFollowUpsSwitch.js';

const ICON = 'var(--rumo-icon-md)';

export interface EpicChoice {
  readonly label: string | null;
  readonly value: string;
  readonly choices: readonly PillOption[];
  readonly entries: readonly EpicEntry[];
  readonly action?: PillAction;
  readonly onPick: (epicId: string) => void;
}

export interface WaitsChoice {
  readonly chips: readonly WaitsChip[];
  readonly scope: Omit<PickerScope, 'picked'>;
  readonly onAdd: (taskId: string, title: string) => void;
  readonly onRemove: (taskId: string) => void;
}

export function MoreOptions(props: {
  readonly form: NewTaskForm;
  readonly offersFollowUps: boolean;
  readonly problems: FormProblems;
  readonly options: NewTaskOptions;
  readonly pinnedMachine: string | null;
  readonly applied: RunDefaults | undefined;
  readonly epic: EpicChoice | null;
  readonly waits: WaitsChoice | null;
  readonly onChange: (change: Partial<NewTaskForm>) => void;
}): ReactNode {
  const { form, offersFollowUps, problems, options, pinnedMachine, epic, waits, onChange } = props;
  const { applied } = props;
  const [chosen, setChosen] = useState(() => moreOptionsOpen(form, problems));
  const panelId = useId();
  const forced = problems.lane !== undefined || problems.agent !== undefined;
  const open = chosen || forced;
  const labels = splitLabels(form.labels);
  const summary = moreOptionsSummary(form, waits === null ? 0 : waits.chips.length);
  const epicIcon = epic?.entries.find((entry) => entry.id === epic.value)?.icon ?? null;
  const Caret = open ? CaretDown : CaretRight;

  return (
    <section className="rumo-more" aria-label="More options">
      <div className="rumo-more-bar">
        <button
          type="button"
          className="rumo-more-head"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setChosen(!open)}
        >
          <Caret size={ICON} weight="bold" aria-hidden="true" />
          More options
        </button>
        {open ? null : (
          <div className="rumo-more-summary">
            {labels.map((label) => (
              <span key={label} className="rumo-more-chip">
                <Tag size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
                {label}
              </span>
            ))}
            <span className="rumo-more-text">
              {epic?.label == null ? null : (
                <>
                  Epic: <EntityGlyph value={epicIcon} />
                  {epic.label}
                  {summary === '' ? null : ' · '}
                </>
              )}
              {summary === '' && epic?.label == null ? MORE_OPTIONS_DEFAULTS : summary}
            </span>
          </div>
        )}
      </div>
      {open ? (
        <div id={panelId} className="rumo-more-grid">
          <NativeSelect
            label="Model"
            value={form.model}
            data={[...newTaskRunOptions('model', applied, form.model)]}
            onChange={(event) => onChange({ model: event.currentTarget.value })}
          />
          <NativeSelect
            label="Effort"
            value={form.effort}
            data={[...newTaskRunOptions('effort', applied, form.effort)]}
            onChange={(event) =>
              onChange({ effort: event.currentTarget.value as NewTaskForm['effort'] })
            }
          />
          <LanePicker
            lanesByMachine={options.lanesByMachine}
            pinned={pinnedMachine}
            value={form.lane}
            error={problems.lane}
            onChange={(lane) => onChange({ lane })}
          />
          <div data-span="3">
            <AgentPicker
              agents={options.agents}
              value={form.agent}
              error={problems.agent}
              onChange={(agent) => onChange({ agent })}
            />
          </div>
          <TagsInput
            label="Labels"
            data-span={epic === null ? '3' : undefined}
            placeholder={labels.length === 0 ? 'Add a label, Enter to keep it' : undefined}
            value={labels}
            onChange={(next) => onChange({ labels: next.join(', ') })}
          />
          {epic === null ? null : (
            <Input.Wrapper label="Epic" data-span="2" className="rumo-more-epic">
              <DetailPill
                label="Epic"
                value={epic.value}
                options={epic.choices}
                icon={(value) => (
                  <EpicGlyph epic={epic.entries.find((entry) => entry.id === value)} />
                )}
                {...(epic.action === undefined ? {} : { action: epic.action })}
                onPick={epic.onPick}
              />
            </Input.Wrapper>
          )}
          {waits === null ? null : (
            <Input.Wrapper label="Waits for" data-span="2" className="rumo-more-waits">
              <WaitsForControl
                chips={waits.chips}
                scope={waits.scope}
                busy={false}
                onAdd={waits.onAdd}
                onRemove={waits.onRemove}
              />
            </Input.Wrapper>
          )}
          <AutoDoneSwitch checked={form.autoDone} onChange={(autoDone) => onChange({ autoDone })} />
          {offersFollowUps ? (
            <div data-span={waits === null ? '2' : '3'}>
              <StartsFollowUpsSwitch
                checked={form.startsFollowUps}
                onChange={(startsFollowUps) => onChange({ startsFollowUps })}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
