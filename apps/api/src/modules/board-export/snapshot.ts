import { randomUUID } from 'node:crypto';

import { ACCOUNT_TABLES, type AccountTable } from '@rumo/contract';
import { and, eq, lt, sql } from 'drizzle-orm';

import { accountExportPage } from '../../db/schema/index.js';
import { ApiError } from '../../errors.js';
import type { ScopedDatabase } from '../database/index.js';
import { decodeCursor, encodeCursor, exportPage, unwrapCode, type ExportPage } from './account.js';
import type { Json } from './rows.js';

export const SNAPSHOT_LIFETIME_MS = 60 * 60_000;

const MAX_SEQUENCE = 2_147_483_647;

const sequenceOf = (cursor: string | undefined): number => {
  if (cursor === undefined) return 0;
  const [sequence] = decodeCursor(cursor, 1);
  if (
    typeof sequence !== 'number' ||
    !Number.isSafeInteger(sequence) ||
    sequence < 0 ||
    sequence > MAX_SEQUENCE
  )
    throw new ApiError('bad-request', 'the cursor does not belong to this snapshot');
  return sequence;
};

export const takeSnapshot = async (tx: ScopedDatabase, owner: string): Promise<string> => {
  const unlocked = tx
    .select({
      owner: accountExportPage.owner,
      snapshot: accountExportPage.snapshot,
      accountTable: accountExportPage.accountTable,
      seq: accountExportPage.seq,
    })
    .from(accountExportPage)
    .where(eq(accountExportPage.owner, owner))
    .for('update', { skipLocked: true });
  await tx
    .delete(accountExportPage)
    .where(
      and(
        eq(accountExportPage.owner, owner),
        sql`(${accountExportPage.owner}, ${accountExportPage.snapshot}, ${accountExportPage.accountTable}, ${accountExportPage.seq}) in (${unlocked})`,
      ),
    );
  const snapshot = randomUUID();
  for (const accountTable of ACCOUNT_TABLES) {
    let cursor: string | undefined;
    let sequence = 0;
    do {
      const page = await exportPage(tx, owner, accountTable, cursor);
      try {
        await tx.insert(accountExportPage).values({
          owner,
          snapshot,
          accountTable,
          seq: sequence,
          rows: JSON.stringify(page.rows),
          more: page.next !== null,
        });
      } catch (error) {
        throw new Error(
          `could not store page ${sequence} of ${accountTable} (code ${unwrapCode(error) ?? 'none'})`,
          { cause: error },
        );
      }
      cursor = page.next ?? undefined;
      sequence += 1;
    } while (cursor !== undefined);
  }
  return snapshot;
};

export const snapshotPage = async (
  tx: ScopedDatabase,
  owner: string,
  snapshot: string,
  accountTable: AccountTable,
  cursor: string | undefined,
): Promise<ExportPage> => {
  const sequence = sequenceOf(cursor);
  const [stored] = await tx
    .select({ rows: accountExportPage.rows, more: accountExportPage.more })
    .from(accountExportPage)
    .where(
      and(
        eq(accountExportPage.owner, owner),
        eq(accountExportPage.snapshot, snapshot),
        eq(accountExportPage.accountTable, accountTable),
        eq(accountExportPage.seq, sequence),
      ),
    );
  if (stored === undefined) throw new ApiError('not-found', 'no such snapshot');
  return {
    next: stored.more ? encodeCursor([sequence + 1]) : null,
    rows: JSON.parse(stored.rows) as Json[],
  };
};

export const releaseSnapshot = async (
  tx: ScopedDatabase,
  owner: string,
  snapshot: string,
): Promise<void> => {
  await tx
    .delete(accountExportPage)
    .where(and(eq(accountExportPage.owner, owner), eq(accountExportPage.snapshot, snapshot)));
};

export const expireSnapshots = async (
  tx: ScopedDatabase,
  owner: string,
  now: Date,
): Promise<void> => {
  await tx
    .delete(accountExportPage)
    .where(
      and(
        eq(accountExportPage.owner, owner),
        lt(accountExportPage.createdAt, new Date(now.getTime() - SNAPSHOT_LIFETIME_MS)),
      ),
    );
};
