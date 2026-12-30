import { Button, Stack, TextInput } from '@mantine/core';
import { machineName } from '@rumo/contract';
import { useId, useState, type FormEvent, type ReactNode } from 'react';

import { DialogBody, DialogFoot } from '../components/DialogFrame.js';
import { GATE_FIELD_ORDER } from '../components/gate-parts.js';
import { Key, Plus } from '../components/icons.js';
import {
  Notice,
  SilentReason,
  failureSentence,
  useFailure,
  useSilentReason,
} from '../components/index.js';
import { KeyProblem, unlockWithPassphrase } from '../keys/actions.js';
import { useKeys } from '../keys/KeysProvider.js';
import { PassphraseField } from '../keys/PassphraseField.js';
import { useServers } from '../servers/index.js';
import { TokenActions, TokenFields, type IssuedToken } from './TokenShown.js';
import './machines.css';

export type IssueRequest =
  { readonly kind: 'add' } | { readonly kind: 'reissue'; readonly name: string };

export type IssueLayout = 'dialog' | 'inline';

export const NAME_HELP =
  "Letters, digits, dots, dashes and underscores, up to 64. Use the name in the machine's config.";
export const NAME_INVALID =
  'Use only letters, digits, dots, dashes and underscores, without spaces.';
export const MACHINE_NOT_IN_APP =
  'Adding a machine is not available in this app. Open this server in a browser to add one.';
export const REISSUE_NOT_IN_APP =
  'Reissuing a token is not available in this app. Open this server in a browser to reissue it.';
export const PASSPHRASE_HELP = 'Needed once to hand the machine your data key.';

const ICON = 'var(--rumo-icon-md)';
const ADD_LEAD = 'The machine could not be added.';
const REISSUE_LEAD = 'The token could not be reissued.';

const reissueExplanation = (name: string): string =>
  `A new token replaces the one ${name} uses now. The old token stops working and the machine must be set up again with the new one.`;

function Fields(props: { readonly inline: boolean; readonly children: ReactNode }): ReactNode {
  return props.inline ? (
    <div className="rumo-issue-fields">{props.children}</div>
  ) : (
    <DialogBody>{props.children}</DialogBody>
  );
}

function Footer(props: { readonly inline: boolean; readonly children: ReactNode }): ReactNode {
  return props.inline ? (
    <div className="rumo-issue-actions">{props.children}</div>
  ) : (
    <DialogFoot>{props.children}</DialogFoot>
  );
}

export function ShownToken(props: {
  readonly shown: IssuedToken;
  readonly layout: IssueLayout;
  readonly onClose: () => void;
}): ReactNode {
  const fields = <TokenFields issued={props.shown} />;
  return props.layout === 'inline' ? (
    <Stack>{fields}</Stack>
  ) : (
    <>
      <DialogBody>{fields}</DialogBody>
      <DialogFoot>
        <TokenActions issued={props.shown} onDone={props.onClose} />
      </DialogFoot>
    </>
  );
}

export function IssueMachineForm(props: {
  readonly request: IssueRequest;
  readonly issue: (name: string) => Promise<string>;
  readonly onClose: () => void;
  readonly shown: IssuedToken | null;
  readonly onShown: (shown: IssuedToken) => void;
  readonly layout: IssueLayout;
  readonly notes?: ReactNode;
}): ReactNode {
  const { request, issue, onClose, shown, onShown, layout } = props;
  const inline = layout === 'inline';
  const { active, clientOf } = useServers();
  const { state, dataKey } = useKeys();
  const [name, setName] = useState(request.kind === 'reissue' ? request.name : '');
  const [passphrase, setPassphrase] = useState('');
  const { failure, report, note, clear } = useFailure();
  const error = failure?.sentence ?? null;
  const [busy, setBusy] = useState(false);
  const remembered = dataKey();
  const nameValid = request.kind === 'reissue' || machineName.safeParse(name.trim()).success;
  const nameError = !nameValid && name.trim() !== '' ? NAME_INVALID : null;
  const silent = useSilentReason(request.kind === 'reissue' ? 'Reissue token' : 'Add machine');
  const silentId = useId();

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const client = active === null ? null : clientOf(active.id);
    if (client === null || state.status !== 'unlocked' || silent !== null) return;
    setBusy(true);
    clear();
    const work = async (): Promise<IssuedToken> => {
      const text =
        remembered ?? (await unlockWithPassphrase(client, state.keys.owner, passphrase)).dataKey;
      const machine = name.trim();
      return {
        name: machine,
        token: await issue(machine),
        dataKey: text,
        url: active === null ? '' : new URL(active.url).origin,
      };
    };
    work()
      .then(onShown, (cause: unknown) => {
        if (cause instanceof KeyProblem) note(cause.message);
        else report(failureSentence(request.kind === 'add' ? ADD_LEAD : REISSUE_LEAD, cause));
      })
      .finally(() => setBusy(false));
  };

  if (shown !== null) {
    return <ShownToken shown={shown} layout={layout} onClose={onClose} />;
  }

  const reissue = request.kind === 'reissue';
  return (
    <form onSubmit={submit} className={inline ? undefined : 'rumo-dialog-form'}>
      <Fields inline={inline}>
        {reissue ? (
          <p>{reissueExplanation(request.name)}</p>
        ) : (
          <TextInput
            label="Name"
            description={NAME_HELP}
            inputWrapperOrder={GATE_FIELD_ORDER}
            value={name}
            error={nameError}
            onChange={(event) => {
              setName(event.currentTarget.value);
              clear();
            }}
            data-autofocus
          />
        )}
        {props.notes}
        {remembered === null ? (
          <PassphraseField
            label="Passphrase"
            description={PASSPHRASE_HELP}
            value={passphrase}
            onChange={(value) => {
              setPassphrase(value);
              clear();
            }}
            autoComplete="current-password"
          />
        ) : null}
        {error === null ? null : <Notice tone="danger">{error}</Notice>}
        <SilentReason id={silentId} reason={silent} />
      </Fields>
      <Footer inline={inline}>
        {inline && !reissue ? null : (
          <Button variant="subtle" color="var(--rumo-text)" onClick={onClose}>
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          loading={busy}
          disabled={!nameValid || (remembered === null && passphrase === '') || silent !== null}
          aria-describedby={silent === null ? undefined : silentId}
          leftSection={
            reissue ? (
              <Key size={ICON} weight="bold" aria-hidden="true" />
            ) : (
              <Plus size={ICON} weight="bold" aria-hidden="true" />
            )
          }
          {...(reissue
            ? { variant: 'subtle', color: 'var(--rumo-danger)' }
            : inline
              ? { variant: 'default' }
              : {})}
        >
          {reissue ? 'Reissue token' : 'Add machine'}
        </Button>
      </Footer>
    </form>
  );
}
