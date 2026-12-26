import { useCallback, useEffect, useRef, useState } from 'react';

import { useFailure } from '../../components/index.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import type { ListKey } from './list-filter.js';
import type { ListGroupCards } from './list-groups.js';

export interface Notice {
  readonly uid: string;
  readonly group: ListKey;
  readonly index: number;
  readonly card: BoardCard;
  readonly text: string;
  readonly href: string | null;
  readonly action: string;
  readonly undo: (() => Promise<string | null>) | null;
  readonly busy: boolean;
}

export type Leaving = Pick<Notice, 'uid' | 'group' | 'index' | 'action'>;

export type Announced = Pick<Notice, 'text' | 'href' | 'undo'>;

export const NOTICE_KEY = 'notice';

interface Settled {
  readonly leaving: Leaving;
  readonly ok: boolean;
}

const rowsOf = (group: ListKey): NodeListOf<HTMLElement> =>
  document.querySelectorAll<HTMLElement>(`li[data-kind='${group}']`);

const find = (root: ParentNode | undefined, selector: string): HTMLElement | null =>
  root?.querySelector<HTMLElement>(selector) ?? null;

export const rowWith = (uid: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>('li[data-row]')].find(
    (row) => row.dataset.row === uid,
  );

export const focusAfterLeaving = (group: ListKey, index: number): HTMLElement | null =>
  find(document, '[data-list-undo]') ??
  find(rowsOf(group)[index], '.rumo-list-title a') ??
  find(document, `[data-heading='${group}']`) ??
  find(document, "[data-heading='needs-me']") ??
  find(document, "[data-heading='page']");

export function useListWrites(groups: readonly ListGroupCards[]) {
  const [working, setWorking] = useState<ReadonlySet<string>>(new Set());
  const { failure, report, clear } = useFailure<string>();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [settled, setSettled] = useState<Settled | null>(null);
  const focusAfter = useRef<Leaving | null>(null);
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
      const leaving = focusAfter.current;
      if (leaving?.uid === uid) setSettled({ leaving, ok: sentence === null });
      setWorking((current) => new Set([...current].filter((other) => other !== uid)));
      if (sentence !== null) report(sentence, uid);
    },
    [clear, report],
  );

  const dropMessages = useCallback((): void => {
    setNotice(null);
    clear();
  }, [clear]);

  const dismissNotice = useCallback((): void => setNotice(null), []);

  const leave = useCallback((leaving: Leaving): void => {
    focusAfter.current = leaving;
  }, []);

  const announce = useCallback((card: BoardCard, leaving: Leaving, announced: Announced): void => {
    setNotice({ ...leaving, ...announced, card, busy: false });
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
    if (settled === null || focusAfter.current !== settled.leaving) return;
    const { leaving: target, ok } = settled;
    if (holds(target.group, target.uid) === ok) return;
    focusAfter.current = null;
    if (!ok) {
      find(rowWith(target.uid), `[data-action='${target.action}']`)?.focus();
      return;
    }
    focusAfterLeaving(target.group, target.index)?.focus();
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

  return {
    working,
    failureOf,
    report,
    clear,
    dropMessages,
    dismissNotice,
    notice,
    run,
    leave,
    announce,
    undo,
  };
}
