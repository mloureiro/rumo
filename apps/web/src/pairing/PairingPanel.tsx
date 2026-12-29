import { publicPairRoute } from '@rumo/contract';
import { Button, Stack, Text, TextInput, Title } from '@mantine/core';
import { useId, useState, type FormEvent, type ReactNode } from 'react';

import { callRoute } from '../auth/api.js';
import { WHEN_TOO_MANY } from '../auth/own-reasons.js';
import { GateCard } from '../components/GateCard.js';
import { FieldFailure } from '../components/FieldFailure.js';
import { GATE_FIELD_ORDER, GateActions, pressSubmit } from '../components/gate-parts.js';
import { DeviceMobile } from '../components/icons.js';
import { Notice } from '../components/Notice.js';
import { usePageTitle } from '../components/page-title.js';
import { failureSentence, type OwnReasons } from '../components/request-failure.js';
import { SilentReason } from '../components/SilentReason.js';
import { useSilentReason } from '../components/use-silent-reason.js';
import { isNotAnswering, useServers, type ServerEntry } from '../servers/index.js';
import { ApiError } from '../session/index.js';
import { prepareSigningKey } from '../signing/index.js';

export const DEVICE_LABEL = 'Web browser';
export const PAIR_REFUSED = 'The pairing code was refused or has expired.';

const NOT_PAIRED = 'This device was not paired.';
const PAIRING_REASONS: OwnReasons = {
  ...WHEN_TOO_MANY,
  missing: 'This server does not take pairing codes.',
};

const IN_APP_PAIRING_REASONS: OwnReasons = {
  ...PAIRING_REASONS,
  unexpected: 'The code was refused, or the server could not be reached.',
};

export function PairingPanel({ server }: { readonly server: ServerEntry }): ReactNode {
  const { clientOf, transportContext, markPaired, connectionOf } = useServers();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const silent = useSilentReason('Pair', server.id);
  const silentId = useId();
  usePageTitle('Pairing needed');

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (silent !== null) return;
    setBusy(true);
    setError(null);
    try {
      const normalized = code.trim().toUpperCase();
      if (transportContext.bridge !== null) {
        await transportContext.bridge.pair(server.id, normalized, DEVICE_LABEL);
      } else {
        const client = clientOf(server.id);
        if (client === null) return;
        const key = await prepareSigningKey(server.id);
        const paired = await callRoute(client, publicPairRoute, {
          code: normalized,
          publicKey: key.publicKey,
          label: DEVICE_LABEL,
        });
        await key.commit(paired.keyId);
      }
      markPaired(server.id);
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.status === 403
          ? PAIR_REFUSED
          : failureSentence(
              NOT_PAIRED,
              cause,
              transportContext.bridge === null ? PAIRING_REASONS : IN_APP_PAIRING_REASONS,
            ),
      );
    } finally {
      setBusy(false);
    }
  };

  const refused = error === PAIR_REFUSED ? error : null;

  return (
    <GateCard server={server} online={!isNotAnswering(connectionOf(server.id))}>
      <form
        onSubmit={(event) => void submit(event)}
        onKeyDown={pressSubmit}
        aria-label="Pairing needed"
      >
        <Stack gap="sm">
          <Title order={1}>Pairing needed</Title>
          <Text>
            This server only accepts paired devices. Ask for a one-time pairing code on the server,
            then enter it here.
          </Text>
          <TextInput
            className="rumo-gate-mono"
            label="Pairing code"
            description="Codes work once, for 10 minutes."
            inputWrapperOrder={GATE_FIELD_ORDER}
            {...(refused === null
              ? {}
              : { error: <FieldFailure reason={refused} />, errorProps: { role: 'alert' } })}
            placeholder="XXXX-XXXX"
            value={code}
            onChange={(event) => setCode(event.currentTarget.value)}
            autoComplete="off"
            spellCheck={false}
          />
          {error === null || refused !== null ? null : <Notice tone="danger">{error}</Notice>}
          <SilentReason id={silentId} reason={silent} />
          <GateActions keys>
            <Button
              type="submit"
              loading={busy}
              disabled={code.trim() === '' || silent !== null}
              aria-describedby={silent === null ? undefined : silentId}
              leftSection={
                <DeviceMobile size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
              }
            >
              Pair
            </Button>
          </GateActions>
        </Stack>
      </form>
    </GateCard>
  );
}
