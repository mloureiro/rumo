import { TextInput } from '@mantine/core';
import type { ReactNode } from 'react';

export function PassphraseField(props: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly autoComplete: 'current-password' | 'new-password';
  readonly autoFocus?: boolean;
  readonly description?: string;
  readonly error?: string | null;
}): ReactNode {
  return (
    <TextInput
      type="password"
      label={props.label}
      {...(props.description === undefined ? {} : { description: props.description })}
      {...(props.error == null ? {} : { error: props.error, errorProps: { role: 'alert' } })}
      value={props.value}
      onChange={(event) => props.onChange(event.currentTarget.value)}
      autoComplete={props.autoComplete}
      {...(props.autoFocus === true ? { 'data-autofocus': true } : {})}
    />
  );
}
