import type { WireEpic } from '@rumo/contract';

import type { EpicRow } from './queries.js';

export const toWireEpic = (row: EpicRow): WireEpic => ({
  id: row.id,
  projectId: row.projectId,
  name: row.name,
  icon: row.icon,
  closedAt: row.closedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});
