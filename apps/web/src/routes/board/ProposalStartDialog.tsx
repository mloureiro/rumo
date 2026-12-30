import { Anchor, Button, Modal, Textarea } from '@mantine/core';
import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { STATUS_LOOKS } from '../../components/badge-maps.js';
import { pressSubmit } from '../../components/gate-parts.js';
import { DialogBody, DialogFoot, useDialogFrame } from '../../components/DialogFrame.js';
import { HourglassSimple, Play } from '../../components/icons.js';
import { submitKeys } from '../../components/platform.js';
import { usePhone } from '../../components/layout-tier.js';
import { SilentReason } from '../../components/SilentReason.js';
import { useSilentReason } from '../../components/use-silent-reason.js';
import { useDraft } from '../../drafts/index.js';
import type { Blocker } from '../../tasks/card-model.js';
import './proposal-start.css';

const WIDTH = 600;

export interface ProposalStart {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly blockers?: readonly Blocker[];
}

function BlockerLink(props: {
  readonly blocker: Blocker;
  readonly onOpen: (() => void) | undefined;
}): ReactNode {
  const { blocker } = props;
  if (blocker.title === null) return <>a closed task</>;
  return (
    <Anchor inherit component={Link} to={`/tasks/${blocker.id}`} onClick={props.onOpen}>
      {blocker.title}
    </Anchor>
  );
}

function WaitsNote(props: {
  readonly blockers: readonly Blocker[];
  readonly onOpen: (() => void) | undefined;
}): ReactNode {
  const { blockers, onOpen } = props;
  const [only] = blockers;
  const single = blockers.length === 1 && only !== undefined;
  return (
    <div className="rumo-start-note" role="note">
      <HourglassSimple size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
      <div>
        <p>
          {single ? (
            <>
              Waits for <BlockerLink blocker={only} onOpen={onOpen} />
              {only.status === null ? '' : ` (${STATUS_LOOKS[only.status].label})`}. It moves to
              Todo and starts by itself when that task is done.
            </>
          ) : (
            <>
              Waits for {blockers.length} tasks. It moves to Todo and starts by itself when they are
              done.
            </>
          )}
        </p>
        {single ? null : (
          <ul>
            {blockers.map((blocker) => (
              <li key={blocker.id}>
                <BlockerLink blocker={blocker} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function StartForm(props: {
  readonly id: string;
  readonly initial: string;
  readonly blockers: readonly Blocker[];
  readonly serverId: string | undefined;
  readonly onClose: () => void;
  readonly onStart: (text: string) => void;
  readonly onStartAnyway: ((text: string) => void) | undefined;
  readonly onOpenTask: (() => void) | undefined;
}): ReactNode {
  const [draft, setDraft] = useDraft(`proposal:${props.id}`, props.initial);
  const [text, setText] = useState(draft === '' ? props.initial : draft);
  const { onStartAnyway } = props;
  const phone = usePhone();
  const empty = text.trim() === '';
  const silent = useSilentReason('Start', props.serverId);
  const silentId = useId();
  const blocked = empty || silent !== null;
  const describedBy = silent === null ? undefined : silentId;
  return (
    <form
      className="rumo-dialog-form"
      onKeyDown={pressSubmit}
      onSubmit={(event) => {
        event.preventDefault();
        if (silent !== null) return;
        setDraft('');
        props.onStart(text);
      }}
    >
      <DialogBody>
        {props.blockers.length === 0 ? null : (
          <WaitsNote blockers={props.blockers} onOpen={props.onOpenTask} />
        )}
        <Textarea
          label="Prompt"
          autosize
          minRows={5}
          value={text}
          onChange={(event) => {
            setText(event.currentTarget.value);
            setDraft(event.currentTarget.value === props.initial ? '' : event.currentTarget.value);
          }}
          data-autofocus
        />
      </DialogBody>
      <DialogFoot notes={<SilentReason id={silentId} reason={silent} />}>
        <Button variant="subtle" color="var(--rumo-text)" onClick={props.onClose}>
          Cancel
        </Button>
        {props.blockers.length === 0 || onStartAnyway === undefined ? null : (
          <Button
            variant="default"
            disabled={blocked}
            aria-describedby={describedBy}
            onClick={() => {
              setDraft('');
              onStartAnyway(text);
            }}
          >
            Start anyway
          </Button>
        )}
        <Button
          type="submit"
          disabled={blocked}
          aria-describedby={describedBy}
          leftSection={<Play size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          rightSection={
            phone ? undefined : (
              <kbd className="rumo-start-keys" aria-hidden="true">
                {submitKeys().join('')}
              </kbd>
            )
          }
        >
          Start
        </Button>
      </DialogFoot>
    </form>
  );
}

export function ProposalStartDialog(props: {
  readonly proposal: ProposalStart | null;
  readonly serverId?: string | undefined;
  readonly onClose: () => void;
  readonly onStart: (text: string) => void;
  readonly onStartAnyway?: (text: string) => void;
  readonly onOpenTask?: () => void;
}): ReactNode {
  const { proposal } = props;
  const frame = useDialogFrame(WIDTH);
  return (
    <Modal
      opened={proposal !== null}
      onClose={props.onClose}
      title={proposal === null ? '' : `Start proposal: ${proposal.title}`}
      {...frame}
      withCloseButton
    >
      {proposal === null ? null : (
        <StartForm
          id={proposal.id}
          initial={proposal.text}
          blockers={proposal.blockers ?? []}
          serverId={props.serverId}
          onClose={props.onClose}
          onStart={props.onStart}
          onStartAnyway={props.onStartAnyway}
          onOpenTask={props.onOpenTask}
        />
      )}
    </Modal>
  );
}
