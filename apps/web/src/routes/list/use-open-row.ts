import { useCallback, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { usePressGuard } from '../../components/index.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import { focusAfterLeaving } from './use-list-writes.js';

interface OpenRow {
  readonly uid: string;
  readonly card: BoardCard;
  readonly index: number;
  readonly scope: string;
  readonly released: boolean;
  readonly held: boolean;
  // The task can be read before the List says it moved, which takes the question cards away.
  readonly picked: boolean;
}

export interface KeptRow {
  readonly card: BoardCard;
  readonly index: number;
}

export interface OpenRowState {
  readonly uid: string | null;
  readonly panelId: string;
  readonly kept: KeptRow | null;
  toggle(card: BoardCard, index: number): void;
  close(): void;
  commanded(uid: string, moves: boolean): void;
  edited(): void;
  picked(own: boolean): void;
  // True from the press that opens a row until its panel has been brought into view.
  readonly pressed: RefObject<boolean>;
  blocks(event: { readonly detail: number }): boolean;
}

const written = (root: Element): boolean =>
  [...root.querySelectorAll('textarea')].some((field) => field.value.trim() !== '');

const focused = (panel: Element): boolean =>
  panel.contains(document.activeElement) &&
  document.activeElement?.closest('[data-reading]') === null;

const inUse = (panel: Element | null): boolean =>
  panel !== null && (focused(panel) || written(panel));

export function useOpenRow(input: {
  readonly needsMe: readonly BoardCard[];
  readonly cards: readonly BoardCard[];
  readonly reports: (card: BoardCard) => boolean;
  readonly shown: boolean;
  readonly scope: string;
  // What has appeared among the rows without the open one leaving.
  readonly noticed: string;
}): OpenRowState {
  const { needsMe, cards, reports, shown, scope, noticed } = input;
  const pressed = useRef(false);
  const panelId = useId();
  const [open, setOpen] = useState<OpenRow | null>(null);

  const at = open === null ? -1 : needsMe.findIndex((card) => cardUid(card) === open.uid);
  const present = needsMe[at];
  if (
    open !== null &&
    present !== undefined &&
    (open.card !== present || open.index !== at || open.scope !== scope || open.held)
  ) {
    setOpen({ ...open, card: present, index: at, scope, held: false });
  }

  const reporting = open !== null && reports(open.card);
  const departed =
    open !== null && at < 0 && reporting && shown && !open.released && open.scope === scope;
  const kept = departed
    ? {
        card: cards.find((card) => cardUid(card) === open.uid) ?? open.card,
        index: open.index,
      }
    : null;

  // A server that stops reporting takes its rows along, and the row stays open for its return.
  useLayoutEffect(() => {
    if (open === null || at >= 0 || !reporting) return;
    if (!departed) setOpen(null);
    else if (!open.held)
      setOpen(
        open.picked || inUse(document.getElementById(panelId)) ? { ...open, held: true } : null,
      );
  }, [open, at, reporting, departed, panelId]);

  const [left, setLeft] = useState(0);
  const drawn = useRef<OpenRow | null>(null);
  useLayoutEffect(() => {
    const before = drawn.current;
    drawn.current = open !== null && shown && (at >= 0 || departed) ? open : null;
    if (before === null || !shown || !reports(before.card)) return;
    if (needsMe.some((card) => cardUid(card) === before.uid)) return;
    if (departed && open?.uid === before.uid) return;
    setLeft((count) => count + 1);
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const next = focusAfterLeaving('needs-me', before.index);
    next?.focus({ preventScroll: true });
    (next?.closest('.rumo-list-row') ?? next)?.scrollIntoView({ block: 'nearest' });
  });

  const toggle = useCallback(
    (card: BoardCard, index: number): void => {
      const uid = cardUid(card);
      pressed.current = true;
      setOpen((current) =>
        current?.uid === uid
          ? null
          : { uid, card, index, scope, released: false, held: false, picked: false },
      );
    },
    [scope],
  );
  const close = useCallback((): void => setOpen(null), []);
  const commanded = useCallback((uid: string, moves: boolean): void => {
    setOpen((current) =>
      current?.uid !== uid
        ? current
        : moves || current.held
          ? { ...current, released: true, held: false, picked: false }
          : { ...current, picked: false },
    );
  }, []);
  const edited = useCallback((): void => {
    setOpen((current) => (current?.released === true ? { ...current, released: false } : current));
  }, []);
  const picked = useCallback((own: boolean): void => {
    setOpen((current) =>
      current === null || current.picked === own
        ? current
        : { ...current, picked: own, released: own ? false : current.released },
    );
  }, []);

  return {
    uid: open?.uid ?? null,
    panelId,
    kept,
    toggle,
    close,
    commanded,
    edited,
    picked,
    pressed,
    blocks: usePressGuard(`${left} ${noticed}`),
  };
}
