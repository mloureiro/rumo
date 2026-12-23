import { useCallback, useEffect, useRef, useState } from 'react';

import { useFailure } from '../../components/index.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import type { ListKey } from './list-filter.js';
import type { ListGroupCards } from './list-groups.js';

export interface Notice {
  readonly uid: string;
  readonly group: ListKey;
  readonly index: number;
  readonly title: string;
  readonly text: string;
  readonly href: string | null;
  readonly action: string;
  readonly undo: (() => Promise<string | null>) | null;
  readonly busy: boolean;
}

export type Leaving = Pick<Notice, 'uid' | 'group' | 'index' | 'action'>;

export type Announced = Pick<Notice, 'text' | 'href' | 'undo'>;

export const NOTICE_KEY = 'notice';

interface FocusAfter extends Leaving {
  readonly outcome?: 'ok' | 'failed';
}

const rowsOf = (group: ListKey): NodeListOf<HTMLElement> =>
  document.querySelectorAll<HTMLElement>(`li[data-kind='${group}']`);

const find = (root: ParentNode | undefined, selector: string): HTMLElement | null =>
  root?.querySelector<HTMLElement>(selector) ?? null;

const rowWith = (uid: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>('li[data-row]')].find(
    (row) => row.dataset.row === uid,
  );

export function useListWrites(groups: readonly ListGroupCards[]) {
  const [working, setWorking] = useState<ReadonlySet<string>>(new Set());
  const { failure, report, clear } = useFailure<string>();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [settled, setSettled] = useState(0);
  const focusAfter = useRef<FocusAfter | null>(null);
  const restoreFocus = useRef<Leaving | null>(null);

  const failureOf = useCallback(
    (key: string): string | null => (failure?.key === key ? failure.sentence : null),
    [failure],
  );

  const run = useCallback(
    async (uid: string, task: () => Promise<string | null>): Promise<void> => {
      setNotice(null);
      setWorking((current) => new Set(current).add(uid));
      clear();
      const sentence = await task();
      if (focusAfter.current?.uid === uid) {
        focusAfter.current = {
          ...focusAfter.current,
          outcome: sentence === null ? 'ok' : 'failed',
        };
        setSettled((count) => count + 1);
      }
      setWorking((current) => new Set([...current].filter((other) => other !== uid)));
      if (sentence !== null) report(sentence, uid);
    },
    [clear, report],
  );

  const leave = useCallback((leaving: Leaving): void => {
    focusAfter.current = leaving;
  }, []);

  const announce = useCallback((card: BoardCard, leaving: Leaving, announced: Announced): void => {
    setNotice({ ...leaving, ...announced, title: card.title, busy: false });
  }, []);

  const undo = async (): Promise<void> => {
    if (notice === null || notice.undo === null) return;
    const current = notice;
    clear();
    setNotice({ ...current, busy: true });
    const sentence = await notice.undo();
    if (sentence === null) restoreFocus.current = current;
    else report(sentence, NOTICE_KEY);
    setNotice((latest) =>
      latest?.undo !== current.undo
        ? latest
        : sentence === null
          ? null
          : { ...latest, busy: false },
    );
  };

  const holds = useCallback(
    (group: ListKey, uid: string): boolean =>
      groups.some(
        (entry) => entry.key === group && entry.cards.some((card) => cardUid(card) === uid),
      ),
    [groups],
  );

  useEffect(() => {
    const target = focusAfter.current;
    if (target?.outcome === undefined) return;
    if (holds(target.group, target.uid) === (target.outcome === 'ok')) return;
    focusAfter.current = null;
    if (target.outcome === 'failed') {
      find(rowWith(target.uid), `[data-action='${target.action}']`)?.focus();
      return;
    }
    (
      find(document, '[data-list-undo]') ??
      find(rowsOf(target.group)[target.index], '.rumo-list-title a') ??
      find(document, `[data-heading='${target.group}']`) ??
      find(document, "[data-heading='needs-me']") ??
      find(document, "[data-heading='page']")
    )?.focus();
  }, [holds, settled]);

  useEffect(() => {
    const target = restoreFocus.current;
    if (target === null || notice !== null) return;
    const row = rowWith(target.uid);
    if (row === undefined) return;
    restoreFocus.current = null;
    (
      find(row, `[data-action='${target.action}']`) ??
      find(row, '[data-action]') ??
      find(row, '.rumo-list-title a')
    )?.focus();
  }, [notice, groups]);

  return { working, failureOf, report, clear, notice, run, leave, announce, undo };
}
