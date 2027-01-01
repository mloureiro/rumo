export const LIST_KEYS = [
  'proposals',
  'backlog',
  'todo',
  'blocked',
  'running',
  'waiting',
  'needs-me',
  'done',
  'closed',
] as const;

export type ListKey = (typeof LIST_KEYS)[number];

export const STATUS_PARAM = 'status';

const inListOrder = (keys: readonly string[]): ListKey[] => {
  const chosen = LIST_KEYS.filter((key) => keys.includes(key));
  return chosen.length === LIST_KEYS.length ? [] : chosen;
};

export const parseFilter = (value: string | null): ListKey[] =>
  inListOrder(value === null ? [] : value.split(','));

export const formatFilter = (filter: readonly ListKey[]): string | null => {
  const chosen = inListOrder(filter);
  return chosen.length === 0 ? null : chosen.join(',');
};

export const toggleFilter = (filter: readonly ListKey[], key: ListKey): ListKey[] =>
  inListOrder(filter.includes(key) ? filter.filter((other) => other !== key) : [...filter, key]);

export const shownKeys = (filter: readonly ListKey[]): readonly ListKey[] =>
  filter.length === 0 ? LIST_KEYS : filter;
