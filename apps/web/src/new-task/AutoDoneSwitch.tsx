import { Switch } from '@mantine/core';
import { useId, type ReactNode } from 'react';

export function AutoDoneSwitch(props: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}): ReactNode {
  const labelId = useId();
  return (
    <div className="rumo-switch-field">
      <span className="rumo-field-label" id={labelId}>
        Auto-done
      </span>
      <Switch
        aria-labelledby={labelId}
        label="Agent may mark it done"
        checked={props.checked}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
    </div>
  );
}
