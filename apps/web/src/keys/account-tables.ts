import {
  ACCOUNT_TABLES,
  FEATURES,
  FEATURE_LABELS,
  type AccountTable,
  type BoardExportRecord,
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

type ExportTable = BoardExportRecord['table'];
type RowOf<T extends ExportTable> = Extract<BoardExportRecord, { table: T }>['row'];
type OptionalKeysOf<R> = R extends unknown
  ? { [K in keyof R]-?: Partial<Pick<R, K>> extends Pick<R, K> ? K : never }[keyof R]
  : never;
type RowKeyFeatures = {
  readonly [T in ExportTable]: { readonly [K in OptionalKeysOf<RowOf<T>>]-?: Feature };
};

const RUN_DEFAULT_KEYS = { defaultModel: 'run-defaults', defaultEffort: 'run-defaults' } as const;

const ROW_KEY_FEATURE: RowKeyFeatures = {
  user: RUN_DEFAULT_KEYS,
  passkey: {},
  machine: {},
  project: RUN_DEFAULT_KEYS,
  epic: { rootTaskId: 'epic-root' },
  directory: { lastUsedAt: 'project-directories' },
  legacy_dirs: {},
  task: {
    engine: 'engines',
    epicId: 'epics',
    proposalSeenAt: 'proposal-seen',
    startsFollowUps: 'follow-up-start',
  },
  task_dependency: {},
  task_pr: {},
  note: {},
  schedule: { engine: 'engines' },
  transcript_run: { directoryId: 'run-directory' },
  transcript_event: {},
  document: {},
  device: {},
};

const keyFeaturesOf = (record: BoardExportRecord): Readonly<Record<string, Feature>> =>
  ROW_KEY_FEATURE[record.table];

const rowValues = (record: BoardExportRecord): Readonly<Record<string, unknown>> =>
  record.row as Record<string, unknown>;

const isUnset = (value: unknown): boolean => value === null || value === false;

const isOffered = (table: AccountTable, features: readonly string[]): boolean => {
  const needed = TABLE_FEATURE[table];
  return needed === null || features.includes(needed);
};

export const offeredTables = (features: readonly string[]): readonly AccountTable[] =>
  ACCOUNT_TABLES.filter((table) => isOffered(table, features));

const valuedKeyFeatures = (records: readonly BoardExportRecord[]): ReadonlySet<Feature> =>
  new Set(
    records.flatMap((record) =>
      Object.entries(keyFeaturesOf(record))
        .filter(([key]) => {
          const value = rowValues(record)[key];
          return value !== undefined && !isUnset(value);
        })
        .map(([, feature]) => feature),
    ),
  );

export const unofferedFeatures = (
  tables: ReadonlySet<AccountTable>,
  records: readonly BoardExportRecord[],
  features: readonly string[],
): readonly Feature[] => {
  const valued = valuedKeyFeatures(records);
  return FEATURES.filter(
    (feature) =>
      !features.includes(feature) &&
      (valued.has(feature) || [...tables].some((table) => TABLE_FEATURE[table] === feature)),
  );
};

export const withoutUnknownNullKeys = (
  records: readonly BoardExportRecord[],
  features: readonly string[],
): readonly BoardExportRecord[] =>
  records.map((record) => {
    const row = rowValues(record);
    const unknown = Object.entries(keyFeaturesOf(record))
      .filter(([key, feature]) => !features.includes(feature) && isUnset(row[key]))
      .map(([key]) => key);
    if (unknown.length === 0) return record;
    return {
      ...record,
      row: Object.fromEntries(Object.entries(row).filter(([key]) => !unknown.includes(key))),
    } as BoardExportRecord;
  });

export const notHeldSentence = (missing: readonly Feature[]): string =>
  `This file holds ${missing.map((feature) => FEATURE_LABELS[feature]).join(' and ')}, which this server does not offer. Update the server, then import the file again.`;
