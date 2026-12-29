import { Select, TextInput } from '@mantine/core';
import type { ReactNode } from 'react';

import { Warning } from '../components/icons.js';
import type { SharedAgent } from '../tasks/agents-model.js';
import type { Lane } from '../tasks/catalog-model.js';
import { agentOptions, laneOptions, type ChoiceOption } from './new-task-model.js';

interface ChoiceProps {
  readonly label: string;
  readonly options: readonly ChoiceOption[] | null;
  readonly value: string;
  readonly error: string | undefined;
  readonly description?: string | null;
  readonly onChange: (value: string) => void;
}

function problem(error: string | undefined): ReactNode {
  return error === undefined ? undefined : (
    <span className="rumo-new-task-error">
      <Warning size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      {error}
    </span>
  );
}

function Choice(props: ChoiceProps): ReactNode {
  const { label, options, value, error, onChange } = props;
  if (options === null) {
    return (
      <TextInput
        label={label}
        value={value}
        error={problem(error)}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    );
  }
  return (
    <Select
      label={label}
      data={options.map((option) => ({ value: option.value, label: option.label }))}
      value={value}
      description={props.description ?? undefined}
      inputWrapperOrder={['label', 'input', 'description', 'error']}
      error={problem(error)}
      allowDeselect={false}
      onChange={(next) => onChange(next ?? '')}
    />
  );
}

export function LanePicker(props: {
  readonly lanesByMachine: ReadonlyMap<string, readonly Lane[]> | undefined;
  readonly pinned: string | null;
  readonly value: string;
  readonly error: string | undefined;
  readonly onChange: (value: string) => void;
}): ReactNode {
  const { lanesByMachine, pinned, value, error, onChange } = props;
  return (
    <Choice
      label="Lane"
      options={laneOptions(lanesByMachine, pinned, value)}
      value={value}
      error={error}
      onChange={onChange}
    />
  );
}

export function AgentPicker(props: {
  readonly agents: readonly SharedAgent[] | undefined;
  readonly value: string;
  readonly error: string | undefined;
  readonly onChange: (value: string) => void;
}): ReactNode {
  const { agents, value, error, onChange } = props;
  return (
    <Choice
      label="Agent"
      options={agentOptions(
        agents?.map((agent) => agent.name),
        value,
      )}
      value={value}
      error={error}
      description={agents?.find((agent) => agent.name === value)?.description ?? null}
      onChange={onChange}
    />
  );
}
