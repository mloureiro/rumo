import { useEffect, useRef, useState, type ReactNode } from 'react';

import { FormFailure } from '../../components/FormFailure.js';
import { Play } from '../../components/icons.js';
import { useFailure } from '../../components/index.js';
import { isOpenProposal, type BoardCard } from '../../tasks/card-model.js';
import { useTaskList } from '../../tasks/task-list.js';
import { isUnseen, useMarkSeen } from '../list/proposal-seen.js';
import { ProposalStartDialog } from '../board/ProposalStartDialog.js';
import { RelatedItem } from './details/RelatedItem.js';
import type { FollowUpProposal, TaskActions, TaskData } from './task-data.js';
import type { RelatedTask, TaskView } from './task-model.js';

const UNSEEN = 'Unseen';
const WAITS = 'waits';

function markOf(card: BoardCard | undefined, features: readonly string[]): string | null {
  if (card === undefined) return null;
  if (isOpenProposal(card.task) && isUnseen(card.task, features)) return UNSEEN;
  if (card.task.status === 'todo' && (card.task.waitsFor ?? []).length > 0) return WAITS;
  return null;
}

function FollowUpRow(props: {
  readonly followUp: RelatedTask;
  readonly mark: string | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onStart: () => void;
}): ReactNode {
  const { followUp, mark, busy, error } = props;
  return (
    <li data-follow-up={followUp.id}>
      <RelatedItem
        id={followUp.id}
        title={followUp.title}
        icon={followUp.icon}
        status={followUp.closed ? 'closed' : followUp.status}
        state={followUp.state}
        mark={mark}
      >
        {isOpenProposal(followUp) ? (
          <button
            type="button"
            className="rumo-details-start"
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) props.onStart();
            }}
          >
            <Play size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
            Start
          </button>
        ) : null}
      </RelatedItem>
      <FormFailure reason={error} />
    </li>
  );
}

export function FollowUps(props: {
  readonly view: TaskView;
  readonly data: TaskData;
  readonly actions: TaskActions;
}): ReactNode {
  const { view, data, actions } = props;
  const { followUps } = view;
  const markSeen = useMarkSeen();
  const { tasks, features } = useTaskList();
  const [busy, setBusy] = useState<string | null>(null);
  const [proposal, setProposal] = useState<FollowUpProposal | null>(null);
  const [started, setStarted] = useState<string | null>(null);
  const { failure, report, clear } = useFailure<string>();
  const list = useRef<HTMLUListElement>(null);

  const open = async (id: string): Promise<void> => {
    clear();
    setBusy(id);
    const opened = await actions.openFollowUp(id);
    setBusy(null);
    if (typeof opened === 'string') {
      report(opened, id);
      return;
    }
    markSeen(data, [id]).catch(() => undefined);
    setProposal(opened);
  };

  const start = async (text: string, anyway: boolean): Promise<void> => {
    if (proposal === null) return;
    setProposal(null);
    setBusy(proposal.id);
    const sentence = await actions.startFollowUp(proposal, text, anyway);
    setBusy(null);
    if (sentence === null) setStarted(proposal.id);
    else report(sentence, proposal.id);
  };

  useEffect(() => {
    const followUp = followUps.find((candidate) => candidate.id === started);
    if (followUp === undefined || isOpenProposal(followUp)) return;
    setStarted(null);
    if (document.activeElement !== document.body) return;
    list.current?.querySelector<HTMLElement>(`[data-follow-up='${followUp.id}'] a`)?.focus();
  }, [followUps, started]);

  return (
    <>
      <ul className="rumo-details-items" ref={list}>
        {followUps.map((followUp) => (
          <FollowUpRow
            key={followUp.id}
            followUp={followUp}
            mark={markOf(
              tasks.data?.find((card) => card.task.id === followUp.id),
              features,
            )}
            busy={busy !== null}
            error={failure?.key === followUp.id ? failure.sentence : null}
            onStart={() => void open(followUp.id)}
          />
        ))}
      </ul>
      <ProposalStartDialog
        proposal={proposal}
        onClose={() => setProposal(null)}
        onStart={(text) => void start(text, false)}
        onStartAnyway={(text) => void start(text, true)}
      />
    </>
  );
}
