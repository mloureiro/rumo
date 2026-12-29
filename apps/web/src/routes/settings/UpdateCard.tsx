import type { UiUpdateState } from '@rumo/contract';
import { Button } from '@mantine/core';
import type { ReactNode, Ref } from 'react';

import { ArrowsClockwise, Clock, DownloadSimple } from '../../components/icons.js';
import { Notice } from '../../components/index.js';
import { useNow } from '../../time/clock.js';
import { parseTime } from '../../time/format.js';
import {
  SILENT_TOO_LONG_MS,
  canStillCancel,
  checkedText,
  firstCard,
  mayBeRestarting,
  resultTitle,
  sentence,
  stopsAll,
  fullSentence,
  updateSteps,
  whenText,
  type FirstCard,
  type TitleOf,
  type UpdateAction,
} from '../../updates/index.js';
import { GoBack } from './GoBack.js';
import { UpdateSteps } from './UpdateSteps.js';
import { UpdateTaskRows, verdictRows, type TaskRow } from './UpdateTaskRows.js';

export const NOT_BACK_TEXT =
  'The server has not come back yet. Look at Rumo Server in the menu bar of the Mac.';
export const NO_CONTINUA_TEXT =
  'If a task does not continue by itself, you continue it. To let Rumo do it, turn on May act as me for this Mac in Settings, Machines.';
export const FOLDER_STEP =
  'On the Mac, quit Rumo Server, move it to a folder your user can change, such as Applications in your home folder, and open it again.';

const ICON = 'var(--rumo-icon-md)';

const plural = (count: number): string => (count === 1 ? '1 task' : `${count} tasks`);

export interface UpdateCardProps {
  readonly state: UiUpdateState;
  readonly running: readonly TaskRow[];
  readonly oneMachine: boolean;
  readonly mayNeedYou: boolean;
  readonly titleOf: TitleOf;
  readonly silentSince: number | null;
  readonly busy: UpdateAction | null;
  readonly headingRef: Ref<HTMLHeadingElement>;
  readonly onAction: (action: UpdateAction) => void;
  readonly onNow: () => void;
  readonly onBack: () => void;
}

function heading(card: FirstCard): string {
  switch (card.kind) {
    case 'latest':
      return 'You have the latest version';
    case 'ready':
      return `Version ${card.to} is ready`;
    case 'queued':
      return `Version ${card.job.to} waits for ${plural(card.job.waitingFor.length)}`;
    case 'working':
      return card.job.back
        ? `Going back to version ${card.job.to}`
        : `Updating to version ${card.job.to}`;
    case 'failed':
      return resultTitle(card.result);
  }
}

function underline(card: FirstCard, state: UiUpdateState, now: number): string {
  const have = `You have ${state.installed}`;
  switch (card.kind) {
    case 'latest':
      return `Version ${state.installed} · ${checkedText(state, now)}`;
    case 'ready':
      return `${have} · ${checkedText(state, now)}`;
    case 'queued': {
      const at = parseTime(card.job.queuedAt);
      return at === null ? have : `${have} · Waiting since ${whenText(card.job.queuedAt, now)}`;
    }
    case 'working':
      return canStillCancel(card.job)
        ? 'The server restarts. This page stays open and shows the result.'
        : 'The server is restarting. This page stays open and shows the result.';
    case 'failed':
      return `${have} · ${sentence(whenText(card.result.endedAt, now))}`;
  }
}

function Act(props: {
  readonly action: UpdateAction;
  readonly busy: UpdateAction | null;
  readonly icon?: ReactNode;
  readonly plain?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <Button
      {...(props.plain === true
        ? { variant: 'subtle', color: 'var(--rumo-text)' }
        : { variant: 'default', className: 'rumo-button-accent' })}
      leftSection={props.icon}
      loading={props.busy === props.action}
      onClick={() => {
        if (props.busy === null) props.onClick();
      }}
    >
      {props.children}
    </Button>
  );
}

const download = <DownloadSimple size={ICON} weight="bold" aria-hidden="true" />;

function Actions({ card, ...props }: UpdateCardProps & { readonly card: FirstCard }): ReactNode {
  const { state, busy, running, onAction, onNow } = props;
  const tasksRun = running.length > 0;
  let row: ReactNode = null;
  if (card.kind === 'ready' && !stopsAll(state)) {
    row = tasksRun ? (
      <>
        <Act key="now" action="now" busy={busy} icon={download} onClick={onNow}>
          Update now
        </Act>
        <Act
          key="idle"
          action="idle"
          busy={busy}
          icon={<Clock size={ICON} weight="bold" aria-hidden="true" />}
          onClick={() => onAction('idle')}
        >
          Update when no task runs
        </Act>
      </>
    ) : (
      <Act key="idle" action="idle" busy={busy} icon={download} onClick={() => onAction('idle')}>
        Update
      </Act>
    );
  }
  if (card.kind === 'queued' || (card.kind === 'working' && canStillCancel(card.job))) {
    if (card.kind === 'working' && card.job.when === 'now') return null;
    row = (
      <>
        <Act key="cancel" action="cancel" busy={busy} plain onClick={() => onAction('cancel')}>
          Cancel update
        </Act>
        {card.kind === 'queued' && !stopsAll(state) ? (
          <Act key="now" action="now" busy={busy} icon={download} onClick={onNow}>
            Update now
          </Act>
        ) : null}
      </>
    );
  }
  // The card of the last update is not there beside a failure, so going back is offered here.
  if (card.kind === 'failed' && !stopsAll(state)) {
    const back = state.canGoBack;
    const again = state.latest.server !== null;
    if (back !== null || again) {
      row = (
        <>
          {back === null ? null : (
            <GoBack to={back} busy={busy === 'back'} onClick={props.onBack} />
          )}
          {again ? (
            <Act
              key="idle"
              action="idle"
              busy={busy}
              icon={<ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />}
              onClick={() => onAction('idle')}
            >
              Try again
            </Act>
          ) : null}
        </>
      );
    }
  }
  return row === null ? null : <div className="rumo-update-actions">{row}</div>;
}

function Body({ card, ...props }: UpdateCardProps & { readonly card: FirstCard }): ReactNode {
  const { running, titleOf } = props;
  const now = useNow(5_000);
  const where = props.oneMachine ? ' on this Mac' : '';
  // Nothing is going to restart, so nothing is said about a restart or its tasks.
  if ((card.kind === 'ready' || card.kind === 'queued') && stopsAll(props.state)) return null;
  if (card.kind === 'ready') {
    const count = running.length;
    return (
      <>
        <p className="rumo-update-text">
          The server restarts.{' '}
          {count === 0
            ? 'No task is running on this Mac.'
            : `${plural(count)} ${count === 1 ? 'is' : 'are'} running${where}.`}
          {count === 0 || props.oneMachine ? '' : ' Those on this Mac are paused.'}
        </p>
        <UpdateTaskRows label="Running tasks" rows={running} titleOf={titleOf} />
        {count > 0 && props.mayNeedYou ? (
          <p className="rumo-update-text rumo-settings-muted">{NO_CONTINUA_TEXT}</p>
        ) : null}
      </>
    );
  }
  if (card.kind === 'queued') {
    const waited = card.job.waitingFor.map((id) => ({
      id,
      end: running.find((row) => row.id === id)?.end ?? null,
    }));
    return (
      <>
        <p className="rumo-update-text">
          It installs when no task is running on this Mac. New tasks still start.
        </p>
        <UpdateTaskRows label="Tasks it waits for" rows={waited} titleOf={titleOf} />
        {props.mayNeedYou ? (
          <p className="rumo-update-text rumo-settings-muted">{NO_CONTINUA_TEXT}</p>
        ) : null}
      </>
    );
  }
  if (card.kind === 'working') {
    const { job } = card;
    const silent = props.silentSince !== null && mayBeRestarting(job);
    const listed = running.length === 0 || props.oneMachine ? running.length : null;
    const tasks = job.tasks.length === 0 ? listed : job.tasks.length;
    const judged = job.tasks.filter((task) => task.state !== null);
    return (
      <>
        <UpdateSteps steps={updateSteps(job, tasks, silent)} />
        <UpdateTaskRows label="Tasks" rows={verdictRows(judged)} titleOf={titleOf} />
        {silent && now - (props.silentSince as number) > SILENT_TOO_LONG_MS ? (
          <Notice tone="warn">{NOT_BACK_TEXT}</Notice>
        ) : null}
      </>
    );
  }
  if (card.kind === 'failed') {
    const { result } = card;
    return (
      <>
        <Notice tone="danger">
          {result.reason === null ? 'No reason was given.' : fullSentence(result.reason)}{' '}
          {result.outcome === 'failed'
            ? 'Nothing was changed.'
            : 'The previous version is running.'}
        </Notice>
        <UpdateTaskRows label="Tasks" rows={verdictRows(result.tasks)} titleOf={titleOf} />
      </>
    );
  }
  return null;
}

export function UpdateCard(props: UpdateCardProps): ReactNode {
  const { state, busy } = props;
  const now = useNow();
  const card = firstCard(state);
  return (
    <section className="rumo-settings-card rumo-update-card" aria-labelledby="update-state">
      <div className="rumo-update-head">
        <div className="rumo-update-head-text">
          <div aria-live="polite">
            <h2 id="update-state" ref={props.headingRef} tabIndex={-1}>
              {heading(card)}
            </h2>
          </div>
          <p className="rumo-update-line">{underline(card, state, now)}</p>
        </div>
        {state.job === null ? (
          <Button
            variant="subtle"
            color="var(--rumo-text)"
            leftSection={<ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />}
            aria-disabled={busy === 'check' || state.checking || undefined}
            onClick={() => {
              if (busy === null && !state.checking) props.onAction('check');
            }}
          >
            Check now
          </Button>
        ) : null}
      </div>
      {stopsAll(state) ? (
        <Notice tone="warn">
          {fullSentence(state.blocked?.message ?? '')}
          {state.blocked?.code === 'folder' ? ` ${FOLDER_STEP}` : ''}
        </Notice>
      ) : null}
      <Body {...props} card={card} />
      <Actions {...props} card={card} />
    </section>
  );
}
