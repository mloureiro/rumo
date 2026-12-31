import {
  BoardExportError,
  MAX_ACCOUNT_IMPORT_ROWS,
  getClientKeysRoute,
  getClientRunDefaultsRoute,
  importClientAccountRoute,
  parseBoardExportLine,
  setClientRunDefaultsRoute,
  setupClientKeysRoute,
  type AccountTable,
  type BoardExportRecord,
} from '@rumo/contract';
import type { KeySetup } from '@rumo/sealing';

import { callRoute } from '../auth/api.js';
import { ApiError } from '../session/index.js';
import type { ServerClient } from '../transport/client.js';
import { AccountKeyTaken, KeyProblem } from './actions.js';
import { orderBySelfReference } from './account-order.js';
import { notHeldSentence, unofferedFeatures, withoutUnknownNullKeys } from './account-tables.js';
import {
  failureOf,
  notStartedSentence,
  stoppedSentence,
  type ImportFailure,
} from './import-failure.js';
import type { ImportProgressReport, ImportStage, ImportTable } from './import-progress.js';

export interface AccountExport {
  readonly setup: KeySetup;
  readonly records: readonly BoardExportRecord[];
}

export interface ImportCounts {
  readonly inserted: number;
  readonly existing: number;
  readonly invalid: number;
  readonly orphaned: number;
}

export interface ImportedTable extends ImportCounts {
  readonly table: ImportTable;
}

export interface ImportTotals extends ImportCounts {
  readonly tables: readonly ImportedTable[];
}

export const skippedOf = (totals: ImportCounts): number => totals.invalid + totals.orphaned;

export const totalsSentence = (totals: ImportTotals): string =>
  `Imported ${totals.inserted} rows. ${totals.existing} were already here and ${skippedOf(totals)} were skipped.`;

export const IMPORT_ORDER: readonly ImportTable[] = [
  'project',
  'epic',
  'machine',
  'directory',
  'task',
  'task_dependency',
  'schedule',
  'note',
  'task_pr',
  'transcript_run',
  'transcript_event',
  'shared_agents',
  'link_rules',
  'title_rules',
  'setting',
  'legacy_dirs',
];

const DOCUMENT_TABLES = {
  agents: 'shared_agents',
  links: 'link_rules',
  titles: 'title_rules',
  settings: 'setting',
} as const;

const accountTableOf = (record: BoardExportRecord): AccountTable | null => {
  switch (record.table) {
    case 'user':
    case 'passkey':
    case 'device':
      return null;
    case 'document':
      return DOCUMENT_TABLES[record.row.kind];
    default:
      return record.table;
  }
};

const rowOf = (record: BoardExportRecord): Record<string, unknown> => {
  if (record.table !== 'document') return record.row as Record<string, unknown>;
  return Object.fromEntries(Object.entries(record.row).filter(([name]) => name !== 'kind'));
};

export const NOT_AN_EXPORT = 'This file is not an account export.';

export const IMPORT_NOT_IN_APP =
  'Importing an account is not available in this app. Open this server in a browser to import a file.';

export const SETUP_IMPORT_NOT_IN_APP =
  'Importing an account export is not available in this app. Open this server in a browser to restore one.';

export const UNREADABLE_FILE = 'This file could not be read. Choose it again.';

export const readExportFile = (file: File): Promise<string> =>
  file.text().catch((cause: unknown) => {
    throw new KeyProblem(UNREADABLE_FILE, { cause });
  });

export const parseAccountExport = (
  text: string,
  owner: string,
  features: readonly string[],
): AccountExport => {
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  if (lines.length === 0) throw new KeyProblem(NOT_AN_EXPORT);
  const records: BoardExportRecord[] = [];
  try {
    lines.forEach((line, index) => {
      const parsed = parseBoardExportLine(line, index);
      if (index > 0) records.push(parsed as BoardExportRecord);
    });
  } catch (cause) {
    if (cause instanceof BoardExportError) throw new KeyProblem(NOT_AN_EXPORT);
    throw cause;
  }
  const own = records.filter((record) => record.owner === owner);
  const user = own.find((record) => record.table === 'user');
  if (user === undefined) throw new KeyProblem(`This export does not belong to ${owner}.`);
  const { keyId, keySlots } = user.row as {
    keyId: string | null;
    keySlots: KeySetup['slots'] | null;
  };
  if (keyId === null || keySlots === null)
    throw new KeyProblem('This export holds no encryption key.');
  const held = new Set<AccountTable>();
  for (const record of own) {
    const table = accountTableOf(record);
    if (table !== null) held.add(table);
  }
  const missing = unofferedFeatures(held, own, features);
  if (missing.length > 0) throw new KeyProblem(notHeldSentence(missing));
  return { setup: { keyId, slots: keySlots }, records: withoutUnknownNullKeys(own, features) };
};

export class ImportNotStarted extends KeyProblem {
  readonly failure: ImportFailure;

  constructor(cause: unknown) {
    const failure = failureOf(cause);
    super(notStartedSentence(failure), { cause });
    this.failure = failure;
  }
}

export class ImportStopped extends KeyProblem {
  readonly failure: ImportFailure;

  constructor(cause: unknown) {
    const failure = failureOf(cause);
    super(stoppedSentence(failure), { cause });
    this.failure = failure;
  }
}

const storeSetup = async (client: ServerClient, exported: AccountExport): Promise<void> => {
  try {
    await callRoute(client, setupClientKeysRoute, exported.setup);
  } catch (cause) {
    if (!(cause instanceof ApiError && cause.status === 409)) throw cause;
    const { setup } = await callRoute(client, getClientKeysRoute, {});
    if (setup?.keyId !== exported.setup.keyId) throw new AccountKeyTaken();
  }
};

export const storeExportedSetup = (client: ServerClient, exported: AccountExport): Promise<void> =>
  storeSetup(client, exported).catch((cause: unknown) => {
    throw cause instanceof AccountKeyTaken ? cause : new ImportNotStarted(cause);
  });

const storeAccountDefaults = async (
  client: ServerClient,
  exported: AccountExport,
): Promise<void> => {
  const user = exported.records.find(
    (record): record is Extract<BoardExportRecord, { table: 'user' }> => record.table === 'user',
  );
  if (user === undefined) return;
  const { defaultModel, defaultEffort } = user.row;
  if (!defaultModel && !defaultEffort) return;
  const stopped = (cause: unknown): never => {
    throw new ImportStopped(cause);
  };
  const { account } = await callRoute(client, getClientRunDefaultsRoute, {}).catch(stopped);
  const unset = {
    ...(defaultModel && account.model === null ? { model: defaultModel } : {}),
    ...(defaultEffort && account.effort === null ? { effort: defaultEffort } : {}),
  };
  if (Object.keys(unset).length === 0) return;
  await callRoute(client, setClientRunDefaultsRoute, unset).catch(stopped);
};

export const importExportedRows = async (
  client: ServerClient,
  exported: AccountExport,
  onProgress?: (progress: ImportProgressReport) => void,
): Promise<ImportTotals> => {
  const total = { inserted: 0, existing: 0, invalid: 0, orphaned: 0 };
  const tables: ImportedTable[] = [];
  const byTable = new Map<AccountTable, Record<string, unknown>[]>();
  for (const record of exported.records) {
    const table = accountTableOf(record);
    if (table === null) continue;
    const row = rowOf(record);
    const rows = byTable.get(table);
    if (rows === undefined) byTable.set(table, [row]);
    else rows.push(row);
  }
  const rowCount = [...byTable.values()].reduce((sum, rows) => sum + rows.length, 0);
  let sent = 0;
  const send = async (
    stage: ImportStage,
    table: ImportTable,
    rows: readonly Record<string, unknown>[],
  ) => {
    const firstPass = stage !== 'open-questions';
    const counts = { inserted: 0, existing: 0, invalid: 0, orphaned: 0 };
    for (let start = 0; start < rows.length; start += MAX_ACCOUNT_IMPORT_ROWS) {
      onProgress?.({ stage, sent, total: rowCount });
      const batch = rows.slice(start, start + MAX_ACCOUNT_IMPORT_ROWS);
      const result = await callRoute(client, importClientAccountRoute, {
        keyId: exported.setup.keyId,
        table,
        rows: batch,
      }).catch((cause: unknown) => {
        throw new ImportStopped(cause);
      });
      if (firstPass) sent += batch.length;
      counts.inserted += result.inserted;
      counts.existing += result.existing;
      counts.invalid += result.invalid;
      counts.orphaned += result.orphaned;
    }
    return counts;
  };
  for (const table of IMPORT_ORDER) {
    const counts = await send(table, table, orderBySelfReference(table, byTable.get(table) ?? []));
    total.inserted += counts.inserted;
    total.existing += counts.existing;
    total.invalid += counts.invalid;
    total.orphaned += counts.orphaned;
    if (byTable.has(table)) tables.push({ table, ...counts });
    if (table === 'note') {
      await send(
        'open-questions',
        'task',
        (byTable.get('task') ?? []).filter((row) => typeof row.openQuestionNoteId === 'string'),
      );
    }
  }
  await storeAccountDefaults(client, exported);
  return { ...total, tables };
};
