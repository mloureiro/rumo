import type { ReactNode } from 'react';

import { User } from '../../components/icons.js';
import { LoadFailed, loadFailed } from '../../components/index.js';
import { useKeys } from '../../keys/KeysProvider.js';
import { useAccountSummary } from './account-summary-data.js';
import { summaryCounts } from './account-model.js';
import { SettingsSection } from './settings-parts.js';

export const SUMMARY_FAILED = 'The account summary could not be loaded.';

export function AccountSummary(): ReactNode {
  const { state } = useKeys();
  const summary = useAccountSummary();
  if (state.status !== 'unlocked') return null;
  const failed = loadFailed(summary);
  return (
    <SettingsSection id="rumo-account-summary" icon={User} title={state.keys.owner}>
      {failed ? <LoadFailed onRetry={() => summary.refetch()}>{SUMMARY_FAILED}</LoadFailed> : null}
      {summary.data == null && !failed ? (
        <div className="rumo-settings-skeleton" aria-hidden="true" />
      ) : null}
      {summary.data == null ? null : (
        <ul className="rumo-account-counts" aria-label="Summary">
          {summaryCounts(summary.data).map(({ value, word }) => (
            <li key={word}>
              <strong>{value.toLocaleString('en-US')}</strong> <span>{word}</span>
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}
