import { Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core';
import { machineName } from '@rumo/contract';
import { useState, type FormEvent, type ReactNode } from 'react';

import { messageOf } from '../../auth/messages.js';
import { ArrowsClockwise, CheckCircle, Plus } from '../../components/icons.js';
import { Notice, useFailure, usePhone } from '../../components/index.js';
import { KeyProblem, unlockWithPassphrase } from '../../keys/actions.js';
import { useKeys } from '../../keys/KeysProvider.js';
import { PassphraseField } from '../../keys/PassphraseField.js';
import { useServers } from '../../servers/index.js';
import { SheetBar } from './settings-parts.js';
import { TokenActions, TokenFields, type IssuedToken } from './TokenShown.js';

export type IssueRequest =
  { readonly kind: 'add' } | { readonly kind: 'reissue'; readonly name: string };

type Shown = IssuedToken;

export const NAME_HELP =
  "Letters, digits, dots, dashes and underscores, up to 64. Use the name in the machine's config.";
export const NAME_INVALID =
  'Use only letters, digits, dots, dashes and underscores, without spaces.';
export const PASSPHRASE_HELP = 'Needed once to hand the machine your data key.';

const ICON = 'var(--rumo-icon-md)';

function ShownToken(props: {
  readonly shown: Shown;
  readonly sheet: boolean;
  readonly adding: boolean;
  readonly onClose: () => void;
}): ReactNode {
  const { shown, sheet } = props;
  return (
    <div className={sheet ? 'rumo-sheet-form' : undefined}>
      {sheet ? (
        <SheetBar
          title={props.adding ? `${shown.name} is added` : `New token for ${shown.name}`}
          onClose={props.onClose}
        />
      ) : null}
      <Stack className={sheet ? 'rumo-sheet-fields' : undefined}>
        <TokenFields issued={shown} />
      </Stack>
      <div className={sheet ? 'rumo-sheet-footer' : 'rumo-token-footer'}>
        <TokenActions issued={shown} onDone={props.onClose} />
      </div>
    </div>
  );
}

function Form(props: {
  readonly request: IssueRequest;
  readonly issue: (name: string) => Promise<string>;
  readonly onClose: () => void;
  readonly shown: Shown | null;
  readonly onShown: (shown: Shown) => void;
  readonly sheet: boolean;
}): ReactNode {
  const { request, issue, onClose, shown, onShown, sheet } = props;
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

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const client = active === null ? null : clientOf(active.id);
    if (client === null || state.status !== 'unlocked') return;
    setBusy(true);
    clear();
    const work = async (): Promise<Shown> => {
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
        else report(messageOf(cause));
      })
      .finally(() => setBusy(false));
  };

  if (shown !== null) {
    return (
      <ShownToken shown={shown} sheet={sheet} adding={request.kind === 'add'} onClose={onClose} />
    );
  }

  const reissue = request.kind === 'reissue';
  return (
    <form onSubmit={submit} className={sheet ? 'rumo-sheet-form' : undefined}>
      {sheet ? <SheetBar title="Add machine" onClose={onClose} /> : null}
      <Stack className={sheet ? 'rumo-sheet-fields' : undefined}>
        {reissue ? (
          <Text>
            A new token replaces the one {request.name} uses now. The old token stops working and
            the machine must be set up again with the new one.
          </Text>
        ) : (
          <TextInput
            label="Name"
            description={NAME_HELP}
            value={name}
            error={nameError}
            onChange={(event) => {
              setName(event.currentTarget.value);
              clear();
            }}
            data-autofocus
          />
        )}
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
      </Stack>
      <Group justify="flex-end" className={sheet ? 'rumo-sheet-footer' : 'rumo-form-footer'}>
        {sheet ? null : (
          <Button variant="subtle" color="var(--rumo-text)" onClick={onClose}>
            Cancel
          </Button>
        )}
        <Button
          type="submit"
          loading={busy}
          disabled={!nameValid || (remembered === null && passphrase === '')}
          leftSection={
            reissue ? (
              <ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />
            ) : (
              <Plus size={ICON} weight="bold" aria-hidden="true" />
            )
          }
          {...(reissue ? { variant: 'subtle', color: 'var(--rumo-danger)' } : {})}
        >
          {reissue ? 'Reissue token' : 'Add machine'}
        </Button>
      </Group>
    </form>
  );
}

export function IssueMachineDialog(props: {
  readonly request: IssueRequest | null;
  readonly issue: (name: string) => Promise<string>;
  readonly onClose: () => void;
}): ReactNode {
  const { request, issue } = props;
  const phone = usePhone();
  const [shown, setShown] = useState<Shown | null>(null);
  const sheet = phone && request !== null && (request.kind === 'add' || shown !== null);
  const close = (): void => {
    setShown(null);
    props.onClose();
  };
  return (
    <Modal
      opened={request !== null}
      onClose={close}
      {...(sheet
        ? { fullScreen: true, withCloseButton: false }
        : {
            title:
              shown === null ? (
                request?.kind === 'reissue' ? (
                  `Reissue token for ${request.name}?`
                ) : (
                  'Add machine'
                )
              ) : (
                <span className="rumo-token-title">
                  <CheckCircle size={ICON} weight="fill" aria-hidden="true" />
                  {request?.kind === 'add'
                    ? `${shown.name} is added`
                    : `New token for ${shown.name}`}
                </span>
              ),
          })}
      classNames={sheet ? { content: 'rumo-sheet', body: 'rumo-sheet-body' } : {}}
      centered
      size="lg"
    >
      {request === null ? null : (
        <Form
          request={request}
          issue={issue}
          onClose={close}
          shown={shown}
          onShown={setShown}
          sheet={sheet}
        />
      )}
    </Modal>
  );
}
