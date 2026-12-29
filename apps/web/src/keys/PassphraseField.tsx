import { TextInput } from '@mantine/core';
import { MIN_PASSPHRASE_LENGTH } from '@rumo/sealing';
import type { ReactNode } from 'react';

import { FieldFailure } from '../components/FieldFailure.js';
import { GATE_FIELD_ORDER } from '../components/gate-parts.js';

export const PASSPHRASE_HINT = `At least ${MIN_PASSPHRASE_LENGTH} characters.`;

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
      inputWrapperOrder={GATE_FIELD_ORDER}
      {...(props.description === undefined ? {} : { description: props.description })}
      {...(props.error == null
        ? {}
        : { error: <FieldFailure reason={props.error} />, errorProps: { role: 'alert' } })}
      value={props.value}
      onChange={(event) => props.onChange(event.currentTarget.value)}
      autoComplete={props.autoComplete}
      {...(props.autoFocus === true ? { 'data-autofocus': true } : {})}
    />
  );
}
