import type { WireEpic } from '@rumo/contract';

import type { ListedEpic } from './queries.js';

export const toWireEpic = (row: ListedEpic, options: { withRoot?: boolean } = {}): WireEpic => ({
  id: row.id,
  projectId: row.projectId,
  name: row.name,
  icon: row.icon,
  closedAt: row.closedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  ...(options.withRoot === true ? { rootTaskId: row.presentRootId } : {}),
});
