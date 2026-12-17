import {
  ACCOUNT_TABLES,
  FEATURES,
  FEATURE_LABELS,
  type AccountTable,
  type Feature,
} from '@rumo/contract';

const TABLE_FEATURE: Readonly<Record<AccountTable, Feature | null>> = {
  task: null,
  task_dependency: 'dependencies',
  schedule: null,
  note: null,
  task_pr: null,
  machine: null,
  shared_agents: null,
  link_rules: null,
  title_rules: null,
  transcript_run: null,
  transcript_event: null,
  project: null,
  epic: 'epics',
  directory: null,
  legacy_dirs: null,
  setting: null,
  device: null,
};

const isOffered = (table: AccountTable, features: readonly string[]): boolean => {
  const needed = TABLE_FEATURE[table];
  return needed === null || features.includes(needed);
};

export const offeredTables = (features: readonly string[]): readonly AccountTable[] =>
  ACCOUNT_TABLES.filter((table) => isOffered(table, features));

export const unofferedFeatures = (
  tables: ReadonlySet<AccountTable>,
  features: readonly string[],
): readonly Feature[] =>
  FEATURES.filter(
    (feature) =>
      !features.includes(feature) && [...tables].some((table) => TABLE_FEATURE[table] === feature),
  );

export const notHeldSentence = (missing: readonly Feature[]): string =>
  `This file holds ${missing.map((feature) => FEATURE_LABELS[feature]).join(' and ')}, which this server does not offer. Update the server, then import the file again.`;
