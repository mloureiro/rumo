import { DndContext, DragOverlay } from '@dnd-kit/core';
import { Button, VisuallyHidden } from '@mantine/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { Checks, Plus, Sparkle, Tray } from '../../components/icons.js';
import {
  failureSentence,
  usePageTitle,
  useFailure,
  useNewTask,
  usePhone,
} from '../../components/index.js';
import { featuresOf, useServers } from '../../servers/index.js';
import { ServerUnavailable } from '../../transport/client.js';
import { usePromptOf, type BoardData } from '../board/board-data.js';
import { useNow } from '../../time/clock.js';
import { BoardAlert, BoardSources, REFRESH_WARNING } from '../board/index.js';
import { ProposalStartDialog } from '../board/ProposalStartDialog.js';
import {
  cardUid,
  sealPromptAsUser,
  type BoardCard,
  type OpenedPrompt,
} from '../../tasks/card-model.js';
import { DISCARD_LEAD, MOVE_LEAD, START_LEAD, useBacklogActions } from './backlog-actions.js';
import {
  neighboursOf,
  useBacklogReorder,
  type Anchors,
  type ReorderRow,
} from './backlog-reorder.js';
import './backlog.css';
import { BacklogNotice, type NoticeKind } from './BacklogNotice.js';
import { BacklogRow, BacklogRowFace, StaticHandle } from './BacklogRow.js';
import { ProposalRow, type ProposalOrigin } from './ProposalRow.js';
import { isUnseen, useMarkSeen } from './proposal-seen.js';

interface FocusAfter {
  readonly uid: string;
  readonly section: 'proposal' | 'parked';
  readonly action: 'discard' | 'start' | 'move';
  readonly index: number;
  readonly outcome?: 'ok' | 'failed';
}

interface Notice {
  readonly title: string;
  readonly kind: NoticeKind;
  readonly section: FocusAfter['section'];
  readonly index: number;
  readonly returnTo: FocusAfter['action'];
  readonly uid: string;
  readonly undo: () => Promise<string | null>;
  readonly busy: boolean;
}

const NOTICE_KEY = 'notice';
const SEEN_KEY = 'seen';
const MARK_SEEN_FAILED = "Couldn't mark the proposals as seen.";

interface Pending {
  readonly card: BoardCard;
  readonly source: BoardData;
  readonly prompt: OpenedPrompt;
}

const rowOf = (card: BoardCard): ReorderRow => ({
  uid: cardUid(card),
  id: card.task.id,
  serverId: card.serverId,
  priority: card.task.priority,
  title: card.title,
});

function SectionHead(props: {
  readonly kind: 'proposal' | 'parked';
  readonly title: string;
  readonly count: number | null;
  readonly phone: boolean;
  readonly children?: ReactNode;
}): ReactNode {
  const { kind, title, count, children } = props;
  return (
    <div className="rumo-backlog-head" data-phone={props.phone ? 'true' : undefined}>
      {kind === 'proposal' ? (
        <Sparkle
          className="rumo-backlog-head-icon"
          size="var(--rumo-icon-md)"
          weight="fill"
          aria-hidden="true"
        />
      ) : (
        <Tray
          className="rumo-backlog-head-icon"
          size="var(--rumo-icon-md)"
          weight="bold"
          aria-hidden="true"
        />
      )}
      <h2 tabIndex={-1} data-heading={kind}>
        {title}
      </h2>
      {count === null ? null : <span className="rumo-backlog-count">{count}</span>}
      {children}
    </div>
  );
}

function RowPlaceholder(): ReactNode {
  return <div className="rumo-backlog-skeleton" aria-hidden="true" />;
}

function BacklogView(props: {
  readonly sources: readonly BoardData[];
  readonly several: boolean;
}): ReactNode {
  const { sources, several } = props;
  const now = useNow();
  const phone = usePhone();
  const { active, connectionOf, select } = useServers();
  const { enabled, open } = useNewTask();
  const promptOf = usePromptOf();
  const markSeen = useMarkSeen();
  const actions = useBacklogActions();
  const [pending, setPending] = useState<Pending | null>(null);
  const [working, setWorking] = useState<ReadonlySet<string>>(new Set());
  const { failure, report, clear } = useFailure<string>();
  const failureOf = (key: string): string | null =>
    failure?.key === key ? failure.sentence : null;
  const focusAfter = useRef<FocusAfter | null>(null);
  const [settled, setSettled] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const restoreFocus = useRef<{ uid: string; section: Notice['section']; action: string } | null>(
    null,
  );

  const cards = useMemo(() => sources.flatMap((source) => source.cards ?? []), [sources]);
  const proposals = useMemo(
    () => cards.filter((card) => card.task.status === 'backlog' && card.task.proposed),
    [cards],
  );
  const parked = useMemo(
    () => cards.filter((card) => card.task.status === 'backlog' && !card.task.proposed),
    [cards],
  );
  const loading = sources.every((source) => source.cards === undefined);
  const filter = sources.find((source) => source.projectFilter !== null)?.projectFilter ?? null;
  const scope = filter?.name ?? null;

  const sourceOf = useCallback(
    (card: BoardCard): BoardData | undefined =>
      sources.find((source) => source.serverId === card.serverId) ?? sources[0],
    [sources],
  );
  const whereOf = (card: BoardCard): string | null => {
    const source = sourceOf(card);
    const names = source?.projectNames ?? null;
    const project =
      filter === null && names !== null && names.size > 1
        ? (names.get(card.task.projectId) ?? null)
        : null;
    const parts = [project, several ? (source?.serverName ?? null) : null].filter(
      (part): part is string => part !== null,
    );
    return parts.length === 0 ? null : parts.join(' · ');
  };
  const originOf = (card: BoardCard): ProposalOrigin | null => {
    const parent = cards.find(
      (candidate) =>
        candidate.serverId === card.serverId && candidate.task.id === card.task.parentId,
    );
    return parent === undefined ? null : { id: parent.task.id, title: parent.title };
  };
  const unseenOf = (card: BoardCard): boolean =>
    card.serverId !== undefined && isUnseen(card.task, featuresOf(connectionOf(card.serverId)));
  const unseen = proposals.filter(unseenOf);

  const run = useCallback(
    async (card: BoardCard, task: () => Promise<string | null>): Promise<void> => {
      const uid = cardUid(card);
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

  const openStart = (card: BoardCard): void => {
    void run(card, async () => {
      const source = sourceOf(card);
      if (source === undefined) return failureSentence(START_LEAD, new ServerUnavailable());
      const prompt = await promptOf(source, card).catch(() => null);
      if (prompt === null) return 'The prompt could not be opened.';
      markSeen(source, [card.task.id]).catch(() => undefined);
      setPending({ card, source, prompt });
      return null;
    });
  };

  const leaving = (
    card: BoardCard,
    section: FocusAfter['section'],
    action: FocusAfter['action'],
  ): void => {
    const list = section === 'proposal' ? proposals : parked;
    focusAfter.current = {
      uid: cardUid(card),
      section,
      action,
      index: list.findIndex((candidate) => cardUid(candidate) === cardUid(card)),
    };
  };

  const start = (text: string, anyway = false): void => {
    if (pending === null) return;
    const { card, source, prompt } = pending;
    setPending(null);
    leaving(card, 'proposal', 'start');
    const back = placeOf(proposals, card);
    void run(card, async () => {
      try {
        const startInput = await sealPromptAsUser(source.keys, card.task.id, prompt.shape, text);
        const failure = anyway
          ? await actions.startAnyway(source, card.task.id, startInput)
          : await actions.move(source, { id: card.task.id, status: 'todo', startInput });
        if (failure === null) announce(card, 'moved', 'proposal', 'start', source, back);
        return failure;
      } catch (error) {
        return failureSentence(START_LEAD, error);
      }
    });
  };

  const discard = (card: BoardCard): void => {
    leaving(card, 'proposal', 'discard');
    const back = placeOf(proposals, card);
    void run(card, async () => {
      const source = sourceOf(card);
      if (source === undefined) return failureSentence(DISCARD_LEAD, new ServerUnavailable());
      const failure = await actions.close(source, card.task.id);
      if (failure === null) announce(card, 'discarded', 'proposal', 'discard', source, back);
      return failure;
    });
  };

  const moveToTodo = (card: BoardCard): void => {
    leaving(card, 'parked', 'move');
    const back = placeOf(parked, card);
    void run(card, async () => {
      const source = sourceOf(card);
      if (source === undefined) return failureSentence(MOVE_LEAD, new ServerUnavailable());
      const failure = await actions.move(source, { id: card.task.id, status: 'todo' });
      if (failure === null) announce(card, 'moved', 'parked', 'move', source, back);
      return failure;
    });
  };

  const undo = async (): Promise<void> => {
    if (notice === null) return;
    const current = notice;
    clear();
    setNotice({ ...current, busy: true });
    const sentence = await current.undo();
    if (sentence === null) {
      restoreFocus.current = {
        uid: current.uid,
        section: current.section,
        action: current.returnTo,
      };
    }
    if (sentence !== null) report(sentence, NOTICE_KEY);
    setNotice((latest) =>
      latest?.undo !== current.undo
        ? latest
        : sentence === null
          ? null
          : { ...latest, busy: false },
    );
  };

  const placeOf = (
    list: readonly BoardCard[],
    card: BoardCard,
  ): { readonly index: number; readonly anchors: Anchors } => ({
    index: list.findIndex((candidate) => cardUid(candidate) === cardUid(card)),
    anchors: neighboursOf(list.map(rowOf), cardUid(card)),
  });

  const announce = (
    card: BoardCard,
    kind: NoticeKind,
    section: Notice['section'],
    returnTo: FocusAfter['action'],
    source: BoardData,
    back: { readonly index: number; readonly anchors: Anchors },
  ): void => {
    setNotice({
      title: card.title,
      kind,
      section,
      index: back.index,
      returnTo,
      uid: cardUid(card),
      undo: () =>
        kind === 'discarded'
          ? actions.reopen(source, card, back.anchors)
          : actions.move(source, { id: card.task.id, status: 'backlog', ...back.anchors }),
      busy: false,
    });
  };

  const markAllSeen = (): void => {
    document.querySelector<HTMLElement>("[data-heading='proposal']")?.focus();
    clear();
    const marking = sources.map((source) =>
      markSeen(
        source,
        unseen
          .filter((card) => sourceOf(card)?.serverId === source.serverId)
          .map((card) => card.task.id),
      ),
    );
    Promise.all(marking).catch(() => report(MARK_SEEN_FAILED, SEEN_KEY));
  };

  const rows = useMemo<ReorderRow[]>(() => parked.map(rowOf), [parked]);
  const onMove = useCallback(
    (row: ReorderRow, anchors: Anchors): void => {
      const card = parked.find((candidate) => cardUid(candidate) === row.uid);
      const source = card === undefined ? undefined : sourceOf(card);
      if (card === undefined || source === undefined) return;
      void run(card, () =>
        actions.move(source, { id: card.task.id, status: 'backlog', ...anchors }),
      );
    },
    [parked, sourceOf, run, actions],
  );
  const reorder = useBacklogReorder(rows, onMove);
  const lifted = parked.find((card) => cardUid(card) === reorder.draggingUid);

  const newBacklogTask = (
    <Button
      variant="default"
      leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
      disabled={!enabled}
      onClick={() => open({ when: 'backlog' })}
    >
      New backlog task
    </Button>
  );

  useEffect(() => {
    const target = focusAfter.current;
    if (target?.outcome === undefined) return;
    const list = target.section === 'proposal' ? proposals : parked;
    const present = list.some((card) => cardUid(card) === target.uid);
    if (present === (target.outcome === 'ok')) return;
    focusAfter.current = null;
    const rows = document.querySelectorAll<HTMLElement>(`li[data-kind='${target.section}']`);
    const row = rows[Math.min(target.index, rows.length - 1)];
    const fallback =
      target.section === 'proposal' ? "[data-heading='parked']" : "[data-heading='page']";
    (
      row?.querySelector<HTMLElement>(`[data-action='${target.action}']`) ??
      document.querySelector<HTMLElement>(fallback)
    )?.focus();
  }, [proposals, parked, settled]);

  useEffect(() => {
    const target = restoreFocus.current;
    if (target === null || notice !== null) return;
    const isTarget = (card: BoardCard): boolean => cardUid(card) === target.uid;
    const proposalAt = proposals.findIndex(isTarget);
    const parkedAt = parked.findIndex(isTarget);
    const landed =
      proposalAt >= 0
        ? { section: 'proposal', at: proposalAt }
        : parkedAt >= 0
          ? { section: 'parked', at: parkedAt }
          : null;
    if (landed === null) return;
    restoreFocus.current = null;
    const action =
      landed.section === target.section
        ? target.action
        : landed.section === 'parked'
          ? 'move'
          : 'start';
    const rows = document.querySelectorAll<HTMLElement>(`li[data-kind='${landed.section}']`);
    rows[landed.at]?.querySelector<HTMLElement>(`[data-action='${action}']`)?.focus();
  }, [notice, proposals, parked]);

  const withNotice = (section: Notice['section'], items: ReactNode[]): ReactNode[] => {
    if (notice === null || notice.section !== section) return items;
    const line = (
      <BacklogNotice
        key="notice"
        title={notice.title}
        kind={notice.kind}
        error={failureOf(NOTICE_KEY)}
        busy={notice.busy}
        onUndo={() => void undo()}
      />
    );
    const at = Math.min(Math.max(notice.index, 0), items.length);
    return [...items.slice(0, at), line, ...items.slice(at)];
  };

  const empty = !loading && proposals.length === 0 && parked.length === 0 && notice === null;

  return (
    <>
      {sources.some((source) => source.refreshFailed) ? (
        <BoardAlert tone="warn">{REFRESH_WARNING}</BoardAlert>
      ) : null}
      {empty ? (
        <div className="rumo-backlog-empty">
          <h2>{scope === null ? 'Nothing parked yet' : `Nothing parked in ${scope}`}</h2>
          <p>
            Park a task here when it should not run yet. Workers never take a Backlog task; move it
            to Todo when it is ready. Tasks an agent proposes land here too, at the top.
          </p>
          <div>{newBacklogTask}</div>
        </div>
      ) : (
        <>
          {loading || proposals.length > 0 || notice?.section === 'proposal' ? (
            <section
              className="rumo-backlog-section"
              aria-label={loading ? 'Proposed' : `Proposed by agents ${proposals.length}`}
              aria-busy={loading ? 'true' : undefined}
            >
              <SectionHead
                kind="proposal"
                title={phone ? 'Proposed' : 'Proposed by agents'}
                count={loading ? null : proposals.length}
                phone={phone}
              >
                {unseen.length === 0 ? null : (
                  <>
                    <span className="rumo-backlog-new">{unseen.length} new</span>
                    <Button
                      className="rumo-backlog-head-end"
                      variant="subtle"
                      leftSection={
                        <Checks size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                      }
                      onClick={markAllSeen}
                    >
                      Mark all seen
                    </Button>
                  </>
                )}
              </SectionHead>
              {failureOf(SEEN_KEY) === null ? null : (
                <p className="rumo-backlog-error" role="alert">
                  {failureOf(SEEN_KEY)}
                </p>
              )}
              <ul className="rumo-backlog-list">
                {loading ? (
                  <li>
                    <RowPlaceholder />
                  </li>
                ) : (
                  withNotice(
                    'proposal',
                    proposals.map((card) => (
                      <ProposalRow
                        key={cardUid(card)}
                        card={card}
                        unseen={unseenOf(card)}
                        phone={phone}
                        now={now}
                        origin={originOf(card)}
                        where={whereOf(card)}
                        busy={working.has(cardUid(card))}
                        error={failureOf(cardUid(card))}
                        onStart={() => openStart(card)}
                        onDiscard={() => discard(card)}
                      />
                    )),
                  )
                )}
              </ul>
            </section>
          ) : null}
          <section
            className="rumo-backlog-section"
            aria-label={loading ? 'Backlog' : `Backlog ${parked.length}`}
            aria-busy={loading ? 'true' : undefined}
          >
            <SectionHead
              kind="parked"
              title="Backlog"
              count={loading ? null : parked.length}
              phone={phone}
            >
              {parked.length === 0 ? null : (
                <span className="rumo-backlog-caption rumo-backlog-head-end">
                  By priority, then your order
                </span>
              )}
            </SectionHead>
            {loading ? (
              <ul className="rumo-backlog-list">
                <li>
                  <RowPlaceholder />
                </li>
              </ul>
            ) : parked.length === 0 && notice?.section !== 'parked' ? (
              <p className="rumo-backlog-note">
                {scope === null ? 'Nothing parked.' : `Nothing parked in ${scope}.`} Park a task
                here when it should not run yet: New task, When: Backlog.
              </p>
            ) : (
              <DndContext {...reorder.dndProps}>
                <ul className="rumo-backlog-list">
                  {withNotice(
                    'parked',
                    parked.map((card) => (
                      <BacklogRow
                        key={cardUid(card)}
                        card={card}
                        phone={phone}
                        now={now}
                        where={whereOf(card)}
                        busy={working.has(cardUid(card))}
                        error={failureOf(cardUid(card))}
                        landing={reorder.landingOf(cardUid(card))}
                        picked={reorder.pickedUid === cardUid(card)}
                        onMoveToTodo={() => moveToTodo(card)}
                        onKeyDown={reorder.onKeyDown(cardUid(card))}
                        onBlur={reorder.onBlur(cardUid(card))}
                      />
                    )),
                  )}
                </ul>
                {createPortal(
                  <DragOverlay dropAnimation={null}>
                    {lifted === undefined ? null : (
                      <ul className="rumo-backlog-lifted">
                        <BacklogRowFace
                          card={lifted}
                          phone={phone}
                          now={now}
                          where={whereOf(lifted)}
                          busy={false}
                          error={null}
                          onMoveToTodo={() => undefined}
                          handle={<StaticHandle />}
                          lifted
                        />
                      </ul>
                    )}
                  </DragOverlay>,
                  document.body,
                )}
              </DndContext>
            )}
          </section>
        </>
      )}
      <VisuallyHidden role="status" aria-live="polite">
        {reorder.said}
      </VisuallyHidden>
      <ProposalStartDialog
        proposal={
          pending === null
            ? null
            : {
                id: pending.card.task.id,
                title: pending.card.title,
                text: pending.prompt.text,
                blockers: pending.card.blockers,
              }
        }
        onClose={() => setPending(null)}
        onStart={(text) => start(text)}
        onStartAnyway={(text) => start(text, true)}
        onOpenTask={() => {
          const serverId = pending?.card.serverId;
          if (serverId !== undefined && serverId !== active?.id) select(serverId);
        }}
      />
    </>
  );
}

export function BacklogPage(): ReactNode {
  usePageTitle('Backlog');
  return (
    <div className="rumo-backlog">
      <h1 className="rumo-backlog-heading" tabIndex={-1} data-heading="page">
        Backlog
      </h1>
      <BoardSources>
        {(sources, several) => <BacklogView sources={sources} several={several} />}
      </BoardSources>
    </div>
  );
}
