import { getClientKeysRoute } from '@rumo/contract';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { callRoute } from '../../auth/api.js';
import { Key } from '../../components/icons.js';
import { LoadFailed, loadFailed } from '../../components/index.js';
import { useServers } from '../../servers/index.js';
import { SettingsSection } from './settings-parts.js';

export const SLOTS_FAILED = 'What opens the key could not be loaded.';

const SLOT_NAMES = { passphrase: 'Passphrase', recovery: 'Recovery key' } as const;

export function KeyFacts(props: { readonly keyId: string }): ReactNode {
  const { active, clientOf } = useServers();
  const setup = useQuery({
    queryKey: ['key-slots', active?.id ?? null],
    queryFn: async ({ signal }) => {
      const client = active === null ? null : clientOf(active.id);
      return client === null
        ? null
        : (await callRoute(client, getClientKeysRoute, {}, { signal })).setup;
    },
  });
  const failed = loadFailed(setup);
  return (
    <SettingsSection id="rumo-encryption-key" icon={Key} title="Key">
      <dl className="rumo-key-facts">
        <dt>Key id</dt>
        <dd>
          <code className="rumo-mono">{props.keyId}</code>
        </dd>
        <dt>Opens with</dt>
        <dd>
          {setup.data?.slots.map((slot) => (
            <span key={slot.kind} className="rumo-key-slot">
              {SLOT_NAMES[slot.kind]}
            </span>
          ))}
          {setup.data === undefined && !failed ? 'Loading…' : null}
        </dd>
      </dl>
      {failed ? <LoadFailed onRetry={() => setup.refetch()}>{SLOTS_FAILED}</LoadFailed> : null}
    </SettingsSection>
  );
}
