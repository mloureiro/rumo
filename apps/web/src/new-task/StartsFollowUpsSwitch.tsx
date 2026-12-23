import { Switch } from '@mantine/core';
import { useId, type ReactNode } from 'react';

export const STARTS_FOLLOW_UPS_LABEL = 'Agent may start its follow-ups';
export const STARTS_FOLLOW_UPS_DESCRIPTION =
  'The tasks its agent creates start without your Start and may mark themselves done.';

export function StartsFollowUpsSwitch(props: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}): ReactNode {
  const labelId = useId();
  return (
    <div className="rumo-switch-field">
      <span className="rumo-field-label" id={labelId}>
        Follow-ups
      </span>
      <Switch
        aria-labelledby={labelId}
        label={STARTS_FOLLOW_UPS_LABEL}
        description={STARTS_FOLLOW_UPS_DESCRIPTION}
        checked={props.checked}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
    </div>
  );
}
