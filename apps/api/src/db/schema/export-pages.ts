import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { owner } from './owner.js';
import { tenantPolicy } from './tenancy.js';

export const accountExportPage = pgTable(
  'account_export_page',
  {
    owner: owner(),
    snapshot: uuid('snapshot').notNull(),
    accountTable: text('account_table').notNull(),
    seq: integer('seq').notNull(),
    rows: text('rows').notNull(),
    more: boolean('more').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.owner, t.snapshot, t.accountTable, t.seq] }),
    check('account_export_page_seq_range', sql`${t.seq} >= 0`),
    tenantPolicy(),
  ],
).enableRLS();
