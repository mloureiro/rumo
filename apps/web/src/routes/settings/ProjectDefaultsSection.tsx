import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { LoadFailed } from '../../components/index.js';
import {
  projectRunDefaults,
  runDefaultOptions,
  sameAsAccount,
  useRunDefaults,
  type RunDefaultField,
} from '../../run-defaults/index.js';
import { DefaultRows, type DefaultRow } from './default-rows.js';
import { DEFAULTS_NOT_LOADED } from './TaskDefaultsPanel.js';
import { SettingsSection } from './settings-parts.js';

const HELP =
  'What a new task or schedule in this project gets when its model or effort is left at Default.';
const ARCHIVED_HELP = 'An archived project takes no new tasks.';
const OWN_META = 'This project has its own.';
const ACCOUNT_META = 'From your account.';
const TITLE = 'Defaults for new tasks';

const FIELDS: readonly { field: RunDefaultField; title: string }[] = [
  { field: 'model', title: 'Model' },
  { field: 'effort', title: 'Effort' },
];

export function ProjectDefaultsSection(props: {
  readonly projectId: string;
  readonly archived: boolean;
}): ReactNode {
  const data = useRunDefaults();
  if (data === null || !data.offered) return null;
  const { defaults } = data;
  if (defaults === undefined && !data.failed) return null;
  const rows: readonly DefaultRow[] =
    defaults === undefined
      ? []
      : FIELDS.map(({ field, title }) => {
          const stored = projectRunDefaults(defaults, props.projectId)[field];
          return {
            field,
            title,
            stored,
            options: runDefaultOptions(field, sameAsAccount(field, defaults.account), stored),
            meta: stored === null ? ACCOUNT_META : OWN_META,
          };
        });
  return (
    <SettingsSection
      id="rumo-project-defaults"
      title={TITLE}
      help={
        props.archived ? (
          ARCHIVED_HELP
        ) : (
          <>
            {HELP} <Link to="/settings/defaults">Account defaults</Link>
          </>
        )
      }
    >
      {defaults === undefined ? (
        <LoadFailed onRetry={data.retry}>{DEFAULTS_NOT_LOADED}</LoadFailed>
      ) : (
        <DefaultRows
          label={TITLE}
          data={data}
          projectId={props.projectId}
          readOnly={props.archived}
          rows={rows}
        />
      )}
    </SettingsSection>
  );
}
