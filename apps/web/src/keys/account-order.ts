import type { AccountTable, BoardExportRecord } from '@rumo/contract';

type RowOf<Table extends BoardExportRecord['table']> = Extract<
  BoardExportRecord,
  { table: Table }
>['row'];

export const SELF_REFERENCE_KEYS = {
  task: 'parentId',
  schedule: 'afterScheduleId',
  note: 'questionNoteId',
} as const satisfies {
  task: keyof RowOf<'task'>;
  schedule: keyof RowOf<'schedule'>;
  note: keyof RowOf<'note'>;
};

const keyOf = (table: AccountTable): string | undefined => {
  const keys: Partial<Record<AccountTable, string>> = SELF_REFERENCE_KEYS;
  return keys[table];
};

export const orderBySelfReference = <Row extends Record<string, unknown>>(
  table: AccountTable,
  rows: readonly Row[],
): readonly Row[] => {
  const key = keyOf(table);
  if (key === undefined) return rows;
  const indexOfId = new Map<unknown, number>();
  rows.forEach((row, index) => indexOfId.set(row.id, index));
  const placed = new Array<boolean>(rows.length).fill(false);
  const ordered: Row[] = [];
  const parentIndexOf = (index: number): number | undefined => {
    const named = rows[index]?.[key];
    return typeof named === 'string' ? indexOfId.get(named) : undefined;
  };
  rows.forEach((_, start) => {
    const chain: number[] = [];
    let current: number | undefined = start;
    while (current !== undefined && !placed[current]) {
      placed[current] = true;
      chain.push(current);
      current = parentIndexOf(current);
    }
    for (let at = chain.length - 1; at >= 0; at -= 1) {
      const row = rows[chain[at] as number];
      if (row !== undefined) ordered.push(row);
    }
  });
  return ordered;
};
