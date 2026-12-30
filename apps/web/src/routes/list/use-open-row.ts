import { useCallback, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { usePressGuard } from '../../components/index.js';
import { cardUid, type BoardCard } from '../../tasks/card-model.js';
import { focusAfterLeaving, rowWith } from './use-list-writes.js';

interface OpenRow {
  readonly uid: string;
  readonly card: BoardCard;
  readonly index: number;
  readonly scope: string;
  readonly released: boolean;
  readonly held: boolean;
  // The task can be read before the List says it moved, which takes the question cards away.
  readonly picked: boolean;
  readonly sending: boolean;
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
  readonly sending: boolean;
  sent(uid: string, under: boolean): void;
  commanded(uid: string, moves: boolean): void;
  edited(): void;
  picked(own: boolean): void;
  readonly openedByPress: RefObject<boolean>;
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
  readonly addedAmongRows: string;
}): OpenRowState {
  const { needsMe, cards, reports, shown, scope, addedAmongRows } = input;
  const openedByPress = useRef(false);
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

  const asks = (card: BoardCard): boolean => card.task.openQuestion;
  const nextQuestion =
    open !== null && at < 0 && reporting && shown && open.released && asks(open.card)
      ? (needsMe.slice(open.index).find(asks) ?? needsMe.find(asks) ?? null)
      : null;

  // The List can show the move before the send ends, and only its end opens the next question.
  const awaited = open !== null && open.sending && asks(open.card);

  // A server that stops reporting takes its rows along, and the row stays open for its return.
  useLayoutEffect(() => {
    if (open === null || at >= 0 || !reporting) return;
    if (nextQuestion !== null) {
      setOpen({
        uid: cardUid(nextQuestion),
        card: nextQuestion,
        index: needsMe.indexOf(nextQuestion),
        scope,
        released: false,
        held: false,
        picked: false,
        sending: false,
      });
      openedByPress.current = true;
    } else if (!departed) setOpen(null);
    else if (!open.held && !awaited)
      setOpen(
        open.picked || inUse(document.getElementById(panelId)) ? { ...open, held: true } : null,
      );
  }, [open, at, reporting, departed, awaited, panelId, nextQuestion, needsMe, scope]);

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
    const opening =
      nextQuestion === null
        ? null
        : rowWith(cardUid(nextQuestion))?.querySelector<HTMLElement>('.rumo-list-title a');
    const next = opening ?? focusAfterLeaving('needs-me', before.index);
    next?.focus({ preventScroll: true });
    (next?.closest('.rumo-list-row') ?? next)?.scrollIntoView({ block: 'nearest' });
  });

  const toggle = useCallback(
    (card: BoardCard, index: number): void => {
      const uid = cardUid(card);
      openedByPress.current = true;
      setOpen((current) =>
        current?.uid === uid
          ? null
          : {
              uid,
              card,
              index,
              scope,
              released: false,
              held: false,
              picked: false,
              sending: false,
            },
      );
    },
    [scope],
  );
  const close = useCallback((): void => setOpen(null), []);
  const sent = useCallback((uid: string, under: boolean): void => {
    setOpen((current) => (current?.uid === uid ? { ...current, sending: under } : current));
  }, []);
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
    sending: awaited,
    sent,
    commanded,
    edited,
    picked,
    openedByPress,
    blocks: usePressGuard(`${left} ${addedAmongRows}`),
  };
}
