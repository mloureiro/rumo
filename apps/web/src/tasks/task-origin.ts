import { useLocation } from 'react-router';

export const TASK_ROUTE = '/tasks/:id';

export interface TaskOrigin {
  readonly listSearch: string;
}

export interface BackTarget {
  readonly to: string;
  readonly name: 'Board' | 'List';
}

export function useListOrigin(): TaskOrigin {
  return { listSearch: useLocation().search };
}

export function backTarget(state: unknown): BackTarget {
  const search = (state as Partial<TaskOrigin> | null)?.listSearch;
  return typeof search === 'string'
    ? { to: `/list${search}`, name: 'List' }
    : { to: '/', name: 'Board' };
}
