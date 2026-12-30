import type { UiUpdateState } from '@rumo/contract';
import { Button } from '@mantine/core';
import type { ReactNode, RefObject } from 'react';

import { ArrowsClockwise, Clock, DownloadSimple } from '../../components/icons.js';
import { Notice } from '../../components/index.js';
import { useNow } from '../../time/clock.js';
import { parseTime } from '../../time/format.js';
import {
  canStillCancel,
  checkedText,
  comesWithServer,
  goBackLabel,
  goBackTarget,
  wentBackText,
  installedWebOf,
  isWeb,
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
import { useTitleWhenGone } from './use-title-when-gone.js';

export const NOT_BACK_TEXT =
  'The server has not come back yet. Look at Rumo Server in the menu bar of the Mac.';
export const NO_CONTINUA_TEXT =
  'If a task does not continue by itself, you continue it. To let Rumo do it, turn on May act as me for this Mac in Settings, Machines.';
export const APP_SILENT_TEXT =
  'Rumo works, but the Rumo Server app on the Mac does not answer. Look at its icon in the menu bar.';
export const NO_RESTART_TEXT = 'Nothing restarts and no task stops.';
export const WEB_CHANGE_TEXT = `${NO_RESTART_TEXT} An open page changes when you reload it.`;
export const WEB_READY_TEXT = `The browser client is Rumo as you open it in a browser. ${WEB_CHANGE_TEXT}`;
export const cancelSkipsText = (version: string): string =>
  `Cancel skips ${version}. A newer version still installs by itself.`;
export const WITH_SERVER_TEXT = 'A new browser client comes with the next server update.';
export const FOLDER_STEP =
  'On the Mac, quit Rumo Server, move it to a folder your user can change, such as Applications in your home folder, and open it again.';

const ICON = 'var(--rumo-icon-md)';

const plural = (count: number): string => (count === 1 ? '1 task' : `${count} tasks`);

export interface UpdateCardProps {
  readonly state: UiUpdateState;
  readonly running: readonly TaskRow[];
  // Every task in `running` is known to be on this Mac.
  readonly allHere: boolean;
  readonly serverAnswers: boolean;
  readonly mayNeedYou: boolean;
  readonly titleOf: TitleOf;
  readonly silent: boolean;
  readonly tooLong: boolean;
  readonly busy: UpdateAction | null;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly onAction: (action: UpdateAction) => void;
  readonly onNow: () => void;
  readonly onBack: () => void;
}

function heading(card: FirstCard): string {
  switch (card.kind) {
    case 'latest':
      return 'You have the latest version';
    case 'ready':
      return card.part === 'web'
        ? `Version ${card.to} of the browser client is ready`
        : `Version ${card.to} is ready`;
    case 'queued':
      return `Version ${card.job.to} waits for ${plural(card.job.waitingFor.length)}`;
    case 'working':
      if (isWeb(card.job)) return `Updating the browser client to version ${card.job.to}`;
      return card.job.back
        ? `Going back to version ${card.job.to}`
        : `Updating to version ${card.job.to}`;
    case 'failed':
      return resultTitle(card.result);
  }
}

function standing(
  card: Exclude<FirstCard, { kind: 'working' }>,
  state: UiUpdateState,
  now: number,
): string {
  const have = `You have ${state.installed}`;
  switch (card.kind) {
    case 'latest': {
      const web = installedWebOf(state);
      return web === state.installed
        ? `Version ${state.installed}`
        : `Server ${state.installed} · Browser client ${web}`;
    }
    case 'ready':
      return card.part === 'web' ? `You have ${installedWebOf(state)}` : have;
    case 'queued': {
      const at = parseTime(card.job.queuedAt);
      return at === null ? have : `${have} · Waiting since ${whenText(card.job.queuedAt, now)}`;
    }
    case 'failed':
      return `You have ${isWeb(card.result) ? installedWebOf(state) : state.installed} · ${sentence(whenText(card.result.endedAt, now))}`;
  }
}

function underline(card: FirstCard, state: UiUpdateState, now: number): string {
  if (card.kind !== 'working') return `${standing(card, state, now)} · ${checkedText(state, now)}`;
  if (isWeb(card.job)) return NO_RESTART_TEXT;
  return canStillCancel(card.job)
    ? 'The server restarts. This page stays open and shows the result.'
    : 'The server is restarting. This page stays open and shows the result.';
}

function Act(props: {
  readonly action: UpdateAction;
  readonly busy: UpdateAction | null;
  readonly icon?: ReactNode;
  readonly plain?: boolean;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly onClick: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const button = useTitleWhenGone(props.headingRef);
  return (
    <Button
      ref={button}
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

function CheckNow(props: UpdateCardProps): ReactNode {
  const button = useTitleWhenGone(props.headingRef);
  const { state, busy } = props;
  return (
    <Button
      ref={button}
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
  );
}

const download = <DownloadSimple size={ICON} weight="bold" aria-hidden="true" />;

function Actions({ card, ...props }: UpdateCardProps & { readonly card: FirstCard }): ReactNode {
  const { state, busy, running, headingRef, onAction, onNow } = props;
  const tasksRun = running.length > 0;
  let row: ReactNode = null;
  let note: string | null = null;
  if (card.kind === 'ready' && card.part === 'web') {
    row = (
      <Act
        key="idle"
        action="idle"
        busy={busy}
        headingRef={headingRef}
        icon={download}
        onClick={() => onAction('idle')}
      >
        Update browser client
      </Act>
    );
  }
  if (card.kind === 'ready' && card.part === 'server' && !stopsAll(state)) {
    row = tasksRun ? (
      <>
        <Act
          key="now"
          action="now"
          busy={busy}
          headingRef={headingRef}
          icon={download}
          onClick={onNow}
        >
          Update now
        </Act>
        <Act
          key="idle"
          action="idle"
          busy={busy}
          headingRef={headingRef}
          icon={<Clock size={ICON} weight="bold" aria-hidden="true" />}
          onClick={() => onAction('idle')}
        >
          Update when no task runs
        </Act>
      </>
    ) : (
      <Act
        key="idle"
        action="idle"
        busy={busy}
        headingRef={headingRef}
        icon={download}
        onClick={() => onAction('idle')}
      >
        Update
      </Act>
    );
  }
  if (card.kind === 'queued' || (card.kind === 'working' && canStillCancel(card.job))) {
    if (card.kind === 'working' && card.job.when === 'now' && !isWeb(card.job)) return null;
    const skips = state.auto === true && state.blocked?.code !== 'went-back';
    if (skips && !isWeb(card.job) && !card.job.back) note = cancelSkipsText(card.job.to);
    row = (
      <>
        <Act
          key="cancel"
          action="cancel"
          busy={busy}
          plain
          headingRef={headingRef}
          onClick={() => onAction('cancel')}
        >
          Cancel update
        </Act>
        {card.kind === 'queued' && !stopsAll(state) ? (
          <Act
            key="now"
            action="now"
            busy={busy}
            headingRef={headingRef}
            icon={download}
            onClick={onNow}
          >
            Update now
          </Act>
        ) : null}
      </>
    );
  }
  // The card of the last update is not there beside a failure, so going back is offered here.
  if (card.kind === 'failed' && (isWeb(card.result) || !stopsAll(state))) {
    const back = goBackTarget(state);
    const { server, web, webWithServer } = state.latest;
    const again = isWeb(card.result) ? web !== null && webWithServer !== true : server !== null;
    if (back !== null || again) {
      row = (
        <>
          {back === null ? null : (
            <GoBack
              to={back.to}
              label={goBackLabel(card.result, back)}
              busy={busy === 'back'}
              headingRef={headingRef}
              onClick={props.onBack}
            />
          )}
          {again ? (
            <Act
              key="idle"
              action="idle"
              busy={busy}
              headingRef={headingRef}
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
  if (row === null) return null;
  return (
    <>
      {note === null ? null : <p className="rumo-update-text rumo-settings-muted">{note}</p>}
      <div className="rumo-update-actions">{row}</div>
    </>
  );
}

function Body({ card, ...props }: UpdateCardProps & { readonly card: FirstCard }): ReactNode {
  const { running, titleOf } = props;
  const where = props.allHere ? ' on this Mac' : '';
  if (card.kind === 'ready' && card.part === 'web')
    return <p className="rumo-update-text">{WEB_READY_TEXT}</p>;
  if (card.kind === 'working' && isWeb(card.job))
    return <UpdateSteps steps={updateSteps(card.job, 0, false)} />;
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
          {count === 0 || props.allHere ? '' : ' Those on this Mac are paused.'}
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
    const silent = props.silent && mayBeRestarting(job);
    const listed = running.length === 0 || props.allHere ? running.length : null;
    const tasks = job.tasks.length === 0 ? listed : job.tasks.length;
    const judged = job.tasks.filter((task) => task.state !== null);
    return (
      <>
        <UpdateSteps steps={updateSteps(job, tasks, silent)} />
        <UpdateTaskRows label="Tasks" rows={verdictRows(judged)} titleOf={titleOf} />
        {silent && props.tooLong ? (
          <Notice tone="warn">{props.serverAnswers ? APP_SILENT_TEXT : NOT_BACK_TEXT}</Notice>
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
  const { state } = props;
  const now = useNow();
  const card = firstCard(state);
  const wentBack = wentBackText(state);
  const webOnly =
    (card.kind === 'ready' && card.part === 'web') || (card.kind === 'working' && isWeb(card.job));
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
        {state.job === null ? <CheckNow {...props} /> : null}
      </div>
      {stopsAll(state) && !webOnly ? (
        <Notice tone="warn">
          {fullSentence(state.blocked?.message ?? '')}
          {state.blocked?.code === 'folder' ? ` ${FOLDER_STEP}` : ''}
        </Notice>
      ) : null}
      {wentBack === null ? null : <p className="rumo-update-text">{wentBack}</p>}
      <Body {...props} card={card} />
      {comesWithServer(state) && card.kind !== 'working' ? (
        <p className="rumo-update-text">{WITH_SERVER_TEXT}</p>
      ) : null}
      <Actions {...props} card={card} />
    </section>
  );
}
