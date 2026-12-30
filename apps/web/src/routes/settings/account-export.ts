import {
  BOARD_EXPORT_FORMAT,
  BOARD_EXPORT_VERSION,
  exportClientAccountRoute,
  getClientKeysRoute,
  releaseSnapshotClientAccountRoute,
  snapshotClientAccountRoute,
  type AccountTable,
} from '@rumo/contract';

import { IMPORT_ORDER } from '../../keys/account-import.js';
import { offeredTables } from '../../keys/account-tables.js';
import type { Page } from '../../pages/index.js';
import {
  EPIC_ROOT_FEATURE,
  RUN_DIRECTORY_FEATURE,
  withFollowUpStart,
} from '../../tasks/task-list.js';

const DOCUMENT_KINDS: Partial<Record<AccountTable, 'agents' | 'links' | 'titles' | 'settings'>> = {
  shared_agents: 'agents',
  link_rules: 'links',
  title_rules: 'titles',
  setting: 'settings',
};

const IMPORT_SEQUENCE: readonly AccountTable[] = IMPORT_ORDER;

const importRank = (table: AccountTable): number =>
  table === 'device' ? IMPORT_SEQUENCE.length : IMPORT_SEQUENCE.indexOf(table);

export const EXPORT_FILE = 'rumo-export.ndjson';
export const EXPORT_MEDIA_TYPE = 'application/x-ndjson';

const recordOf = (owner: string, table: AccountTable, row: Record<string, unknown>) => {
  const kind = DOCUMENT_KINDS[table];
  return kind === undefined
    ? { owner, table, row }
    : { owner, table: 'document', row: { kind, ...row } };
};

export async function buildAccountExport(
  page: Page,
  owner: string,
  serverVersion: string,
  now: Date,
): Promise<string> {
  const { setup } = await page.call(getClientKeysRoute, {});
  const lines: unknown[] = [
    {
      format: BOARD_EXPORT_FORMAT,
      version: BOARD_EXPORT_VERSION,
      createdAt: now.toISOString(),
      source: { kind: 'api', version: serverVersion },
    },
    {
      owner,
      table: 'user',
      row: {
        createdAt: now.toISOString(),
        keyId: setup?.keyId ?? null,
        keySlots: setup?.slots ?? null,
        source: null,
      },
    },
  ];
  const offered = offeredTables(page.features);
  const rowsOf = new Map<AccountTable, Record<string, unknown>[]>();
  const snapshot = page.features.includes('export-snapshot')
    ? (await page.call(snapshotClientAccountRoute, {})).snapshot
    : undefined;
  try {
    for (const table of [...offered].sort((a, b) => importRank(b) - importRank(a))) {
      const rows: Record<string, unknown>[] = [];
      let cursor: string | undefined;
      do {
        const answer = await page.call(exportClientAccountRoute, {
          table,
          ...(cursor === undefined ? {} : { cursor }),
          ...(snapshot === undefined ? {} : { snapshot }),
          ...(table === 'task' ? withFollowUpStart(page.features) : {}),
          ...(table === 'transcript_run' && page.features.includes(RUN_DIRECTORY_FEATURE)
            ? { withRunDirectory: 'true' as const }
            : {}),
          ...(table === 'epic' && page.features.includes(EPIC_ROOT_FEATURE)
            ? { withEpicRoot: 'true' as const }
            : {}),
        });
        rows.push(...answer.rows);
        cursor = answer.next ?? undefined;
      } while (cursor !== undefined);
      rowsOf.set(table, rows);
    }
  } finally {
    if (snapshot !== undefined) {
      await page.call(releaseSnapshotClientAccountRoute, { snapshot }).catch(() => undefined);
    }
  }
  for (const table of offered) {
    for (const row of rowsOf.get(table) ?? []) lines.push(recordOf(owner, table, row));
  }
  return `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`;
}
