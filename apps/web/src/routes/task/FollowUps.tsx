import { Anchor, Button, Switch } from '@mantine/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { PROPOSED_LOOK } from '../../components/badge-maps.js';
import { FormFailure } from '../../components/FormFailure.js';
import { Play } from '../../components/icons.js';
import { StatusBadge, useFailure, type SaveMarks } from '../../components/index.js';
import { LookBadge } from '../../components/LookBadge.js';
import {
  STARTS_FOLLOW_UPS_DESCRIPTION,
  STARTS_FOLLOW_UPS_LABEL,
} from '../../new-task/StartsFollowUpsSwitch.js';
import { isOpenProposal } from '../../tasks/card-model.js';
import { useMarkSeen } from '../backlog/proposal-seen.js';
import { ProposalStartDialog } from '../board/ProposalStartDialog.js';
import { DetailRow } from './DetailRow.js';
import type { FollowUpProposal, TaskActions, TaskData } from './task-data.js';
import type { RelatedTask, TaskView } from './task-model.js';

const SWITCH_MARK = 'followUps';
const ALSO_STARTS = 'Turning it on also starts the proposals already under this task.';

function FollowUpRow(props: {
  readonly followUp: RelatedTask;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onStart: () => void;
}): ReactNode {
  const { followUp, busy, error } = props;
  return (
    <li className="rumo-followup" data-follow-up={followUp.id}>
      <div className="rumo-followup-line">
        {isOpenProposal(followUp) ? (
          <LookBadge look={PROPOSED_LOOK} />
        ) : (
          <StatusBadge status={followUp.closed ? 'closed' : followUp.status} />
        )}
        <Anchor
          className="rumo-followup-title"
          inherit
          component={Link}
          to={`/tasks/${followUp.id}`}
          title={followUp.title}
        >
          <span className="rumo-followup-title-text">{followUp.title}</span>
        </Anchor>
        {isOpenProposal(followUp) ? (
          <Button
            variant="default"
            leftSection={<Play size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            aria-disabled={busy || undefined}
            {...(busy ? { 'data-disabled': true } : {})}
            onClick={() => {
              if (!busy) props.onStart();
            }}
          >
            Start
          </Button>
        ) : null}
      </div>
      <FormFailure reason={error} />
    </li>
  );
}

export function FollowUps(props: {
  readonly view: TaskView;
  readonly data: TaskData;
  readonly actions: TaskActions;
  readonly marks: SaveMarks;
}): ReactNode {
  const { view, data, actions, marks } = props;
  const { followUps, startsFollowUps } = view;
  const markSeen = useMarkSeen();
  const [busy, setBusy] = useState<string | null>(null);
  const [proposal, setProposal] = useState<FollowUpProposal | null>(null);
  const [started, setStarted] = useState<string | null>(null);
  const { failure, report, clear } = useFailure<string>();
  const list = useRef<HTMLUListElement>(null);
  const saving = marks.saving === SWITCH_MARK;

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
    <div className="rumo-followups">
      {startsFollowUps === undefined ? null : (
        <DetailRow marks={marks} name={SWITCH_MARK}>
          <Switch
            className="rumo-task-switch"
            aria-label={STARTS_FOLLOW_UPS_LABEL}
            label={STARTS_FOLLOW_UPS_LABEL}
            description={
              !startsFollowUps && followUps.some(isOpenProposal)
                ? `${STARTS_FOLLOW_UPS_DESCRIPTION} ${ALSO_STARTS}`
                : STARTS_FOLLOW_UPS_DESCRIPTION
            }
            checked={startsFollowUps}
            aria-disabled={saving ? true : undefined}
            onChange={(event) => {
              if (saving) return;
              const on = event.currentTarget.checked;
              void marks.apply(SWITCH_MARK, () => actions.configure({ startsFollowUps: on }));
            }}
          />
        </DetailRow>
      )}
      {followUps.length === 0 ? (
        <p className="rumo-followups-empty">No follow-ups yet.</p>
      ) : (
        <ul className="rumo-followups-list" ref={list}>
          {followUps.map((followUp) => (
            <FollowUpRow
              key={followUp.id}
              followUp={followUp}
              busy={busy !== null}
              error={failure?.key === followUp.id ? failure.sentence : null}
              onStart={() => void open(followUp.id)}
            />
          ))}
        </ul>
      )}
      <ProposalStartDialog
        proposal={proposal}
        onClose={() => setProposal(null)}
        onStart={(text) => void start(text, false)}
        onStartAnyway={(text) => void start(text, true)}
      />
    </div>
  );
}
