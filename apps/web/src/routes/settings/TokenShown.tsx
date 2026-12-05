import { ActionIcon, Button, Group } from '@mantine/core';
import { useEffect, useState, type ReactNode } from 'react';

import { Check, Copy, Warning } from '../../components/icons.js';

export interface IssuedToken {
  readonly name: string;
  readonly token: string;
  readonly dataKey: string;
  readonly url: string;
}

const ICON = 'var(--rumo-icon-md)';
const COPIED_MS = 2_000;

function useCopy(text: string): { readonly copied: boolean; copy(): void } {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return {
    copied,
    copy: () => {
      navigator.clipboard?.writeText(text).then(
        () => setCopied(true),
        () => undefined,
      );
    },
  };
}

function CodeBox(props: {
  readonly label: string;
  readonly value: string;
  readonly copyLabel: string;
  readonly help?: string;
}): ReactNode {
  const { copied, copy } = useCopy(props.value);
  return (
    <div className="rumo-token-field">
      <span className="rumo-token-label">{props.label}</span>
      <div className="rumo-codebox">
        <code>{props.value}</code>
        <ActionIcon
          variant="subtle"
          color="var(--rumo-text-muted)"
          aria-label={props.copyLabel}
          onClick={copy}
        >
          {copied ? (
            <Check size={ICON} weight="bold" aria-hidden="true" />
          ) : (
            <Copy size={ICON} weight="bold" aria-hidden="true" />
          )}
        </ActionIcon>
      </div>
      {props.help === undefined ? null : <span className="rumo-token-help">{props.help}</span>}
    </div>
  );
}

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
      <CodeBox
        label={`Then, on ${issued.name}`}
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
  const { copied, copy } = useCopy(`${props.issued.token}\n${props.issued.dataKey}`);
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
