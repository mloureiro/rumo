import { Button, Group } from '@mantine/core';
import type { ReactNode } from 'react';

import { CodeBox, useCopy } from '../components/index.js';
import { Check, Copy, Warning } from '../components/icons.js';
import './machines.css';

export interface IssuedToken {
  readonly name: string;
  readonly token: string;
  readonly dataKey: string;
  readonly url: string;
}

const ICON = 'var(--rumo-icon-md)';

export function TokenFields(props: { readonly issued: IssuedToken }): ReactNode {
  const { issued } = props;
  return (
    <>
      <div className="rumo-token-warn" role="status">
        <Warning size={ICON} weight="fill" aria-hidden="true" />
        <span>
          <strong>Copy both now.</strong> They are shown once and cannot be read again.
        </span>
      </div>
      <CodeBox label="Token" value={issued.token} copyLabel="Copy token" />
      <CodeBox label="Data key" value={issued.dataKey} copyLabel="Copy data key" />
      <div className="rumo-token-field">
        <span className="rumo-token-label">On the Mac that runs the server</span>
        <span className="rumo-token-help">
          Open the menu-bar menu, choose Connect worker…, paste both and press Connect.
        </span>
      </div>
      <CodeBox
        label="On another computer"
        value={`rumo init --url ${issued.url}`}
        copyLabel="Copy command"
        help="It asks for the token and the data key. Keep the data key as secret as your passphrase."
      />
    </>
  );
}

export function TokenActions(props: {
  readonly issued: IssuedToken;
  readonly onDone: () => void;
}): ReactNode {
  const { state, copy } = useCopy(`${props.issued.token}\n${props.issued.dataKey}`);
  const copied = state === 'copied';
  return (
    <Group justify="flex-end" wrap="nowrap">
      <Button
        variant="default"
        leftSection={
          copied ? (
            <Check size={ICON} weight="bold" aria-hidden="true" />
          ) : (
            <Copy size={ICON} weight="bold" aria-hidden="true" />
          )
        }
        onClick={copy}
      >
        Copy both
      </Button>
      <Button
        leftSection={<Check size={ICON} weight="bold" aria-hidden="true" />}
        onClick={props.onDone}
      >
        Done
      </Button>
    </Group>
  );
}
