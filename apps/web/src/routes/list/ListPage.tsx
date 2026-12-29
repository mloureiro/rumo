import { VisuallyHidden } from '@mantine/core';
import { useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';

import { usePageTitle } from '../../components/index.js';
import { EpicLine } from '../../epics/index.js';
import { BoardSources } from '../board/index.js';
import type { SourceData } from '../board/BoardSources.js';
import {
  STATUS_PARAM,
  formatFilter,
  parseFilter,
  shownKeys,
  toggleFilter,
  type ListKey,
} from './list-filter.js';
import './list.css';
import { ListView } from './ListView.js';

export function ListPage(): ReactNode {
  usePageTitle('List');
  const [params, setParams] = useSearchParams();
  const value = params.get(STATUS_PARAM);
  const filter = useMemo(() => parseFilter(value), [value]);
  const shown = useMemo(() => shownKeys(filter), [filter]);
  const chosen = useRef(filter);
  useLayoutEffect(() => {
    chosen.current = filter;
  }, [filter]);
  const show = useCallback(
    (next: readonly ListKey[]): void => {
      chosen.current = [...next];
      setParams(
        (current) => {
          const changed = new URLSearchParams(current);
          const status = formatFilter(next);
          if (status === null) changed.delete(STATUS_PARAM);
          else changed.set(STATUS_PARAM, status);
          return changed;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  return (
    <div className="rumo-list">
      <VisuallyHidden component="h1" tabIndex={-1} data-heading="page">
        List
      </VisuallyHidden>
      <EpicLine />
      <BoardSources closedRead={shown.includes('closed') ? 'live' : 'never'}>
        {(sources: readonly SourceData[], several) => (
          <ListView
            sources={sources}
            several={several}
            filter={filter}
            onToggle={(key) => show(toggleFilter(chosen.current, key))}
            onClear={() => show([])}
          />
        )}
      </BoardSources>
    </div>
  );
}
