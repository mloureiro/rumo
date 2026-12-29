import { authPasskeySignupOptionsRoute, authPasskeySignupRoute } from '@rumo/contract';
import { Button, PasswordInput, Stack, Text, TextInput } from '@mantine/core';
import { useId, useState, type FormEvent, type ReactNode } from 'react';

import { GATE_FIELD_ORDER, GateActions, pressSubmit } from '../components/gate-parts.js';
import { UserPlus } from '../components/icons.js';
import { Notice } from '../components/Notice.js';
import { failureSentence, type OwnReasons } from '../components/request-failure.js';
import { SilentReason } from '../components/SilentReason.js';
import { useSilentReason } from '../components/use-silent-reason.js';
import type { ServerClient } from '../transport/client.js';
import { callRoute } from './api.js';
import { TOO_MANY_ATTEMPTS } from './own-reasons.js';
import { signingKeyIf } from './sign-in-key.js';
import { createPasskey, passkeySentenceOf, webAuthnAvailable } from './webauthn.js';

export const SIGN_UP_NAME_HINT =
  'Lowercase letters, digits and . _ @ -, starting with a letter or digit.';

const CREATE_FAILED = 'The account could not be created.';
const CREATE_REASONS: OwnReasons = {
  forbidden: 'The server did not accept the name, the token or the passkey.',
  busy: TOO_MANY_ATTEMPTS,
};

export function SignUpForm(props: {
  readonly client: ServerClient;
  readonly serverId: string;
  readonly requestSignature: boolean;
  readonly onSignedIn: () => void;
}): ReactNode {
  const { client, serverId, requestSignature, onSignedIn } = props;
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const available = webAuthnAvailable();
  const silent = useSilentReason('Create account', serverId);
  const silentId = useId();

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (silent !== null) return;
    setBusy(true);
    setError(null);
    try {
      const started = await callRoute(client, authPasskeySignupOptionsRoute, {
        username: name,
        signupToken: token,
      });
      const response = await createPasskey(started.options);
      const key = await signingKeyIf(requestSignature, client, serverId);
      await callRoute(client, authPasskeySignupRoute, {
        flow: started.flow,
        response,
        name,
        ...(key === null ? {} : { publicKey: key.publicKey }),
      });
      await key?.commit();
      onSignedIn();
    } catch (failure) {
      setError(
        passkeySentenceOf(failure) ?? failureSentence(CREATE_FAILED, failure, CREATE_REASONS),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(event) => void submit(event)}
      onKeyDown={pressSubmit}
      aria-label="Create account"
    >
      <Stack gap="sm">
        <TextInput
          label="Name"
          className="rumo-gate-mono"
          description={SIGN_UP_NAME_HINT}
          inputWrapperOrder={GATE_FIELD_ORDER}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          required
        />
        <PasswordInput
          label="Token"
          value={token}
          onChange={(event) => setToken(event.currentTarget.value)}
          required
        />
        {available ? null : (
          <Text size="sm" c="dimmed">
            Creating an account needs a passkey, which this browser does not provide.
          </Text>
        )}
        {error === null ? null : <Notice tone="danger">{error}</Notice>}
        <SilentReason id={silentId} reason={silent} />
        <GateActions keys>
          <Button
            type="submit"
            disabled={!available || silent !== null}
            aria-describedby={silent === null ? undefined : silentId}
            loading={busy}
            leftSection={<UserPlus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          >
            Create account
          </Button>
        </GateActions>
      </Stack>
    </form>
  );
}
