import { Button, Switch, VisuallyHidden } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';

import {
  ArrowsClockwise,
  CaretLeft,
  Key,
  Prohibit,
  WarningCircle,
} from '../../components/icons.js';
import {
  ConfirmDialog,
  FormFailure,
  LoadFailed,
  LoadingShape,
  SaveMark,
  failureSentence,
  useFailure,
  usePhone,
  useSaveMarks,
  useSilentReason,
} from '../../components/index.js';
import { refusalOf } from '../../components/runs-on/runs-on-model.js';
import { REISSUE_NOT_IN_APP, useMachineActions } from '../../machines/index.js';
import { useServers } from '../../servers/index.js';
import {
  RevokedTag,
  stoppedPageSentence,
  useMachinePresence,
  type PresentMachine,
  type UiMachine,
} from '../../components/machines/index.js';
import { useProjects } from '../../projects/index.js';
import { useNow } from '../../time/clock.js';
import { addedOn, agoText, dayTimeText, inText, parseTime } from '../../time/format.js';
import { CliState } from './CliState.js';
import { IssueMachineDialog } from './IssueMachineDialog.js';
import { MachineCatalogSections } from './MachineCatalogSections.js';
import { MachineDirectoriesSection } from './MachineDirectoriesSection.js';
import {
  MachineFeedsSection,
  MachineSchedulesSection,
  MachineTasksSection,
} from './MachineWorkSections.js';
import {
  useMachineDirectories,
  useMachineUsages,
  useReloadPresence,
  useVersionToInstall,
} from './machine-detail-data.js';
import {
  cliFix,
  currentWindows,
  holdsUntil,
  presenceWord,
  windowText,
  type UsageWindow,
} from './machine-model.js';
import { PresenceWord } from './PresenceWord.js';
import { UsageHoldTag } from './UsageHoldTag.js';
import { MACHINES_BASE, SETTINGS_SECTIONS } from './settings-sections.js';
import { Unavailable } from './settings-parts.js';
import { SettingsPageFrame } from './SettingsPageFrame.js';

export const MACHINE_SCOPE =
  'Only this machine: its directories, its feeds and the schedules pinned to it.';
export const GRANT_HINT = 'Defaults to off for a new machine.';

const ICON = 'var(--rumo-icon-md)';
const DAY_MS = 24 * 60 * 60 * 1000;
const USAGE_HIGH_PERCENT = 90;
const MACHINES = SETTINGS_SECTIONS.find((section) => section.path === 'machines');

const offlineNotice = (name: string, since: string | null): string =>
  `${name} has not checked in within the server's online window${
    since === null ? '' : ` (${since.charAt(0).toLowerCase()}${since.slice(1)})`
  }. Pause, Run now and new tasks pinned to it wait until it does.`;

const cliNotice = (machine: UiMachine, versionToInstall: string | null): string | null =>
  machine.clientStatus === 'outdated'
    ? cliFix(machine, versionToInstall)
    : (refusalOf(machine, versionToInstall) ?? null);

const resetText = (at: number | null, now: number): string => {
  if (at === null) return '';
  return ` · resets ${at - now < DAY_MS ? inText(at, now) : dayTimeText(at)}`;
};

function UsageBars(props: {
  readonly windows: readonly UsageWindow[];
  readonly updatedAt: number | null;
  readonly heldUntil: number | null;
  readonly now: number;
}): ReactNode {
  return (
    <ul className="rumo-usage" aria-label="Usage">
      {props.windows.map((window) => {
        const high = window.reached || window.percent >= USAGE_HIGH_PERCENT;
        return (
          <li key={window.label} data-high={high ? '' : undefined}>
            <span className="rumo-usage-bar" aria-hidden="true">
              <span style={{ width: `${Math.min(100, Math.max(0, window.percent))}%` }} />
            </span>
            <span>
              {windowText(window)}
              {high ? (
                <VisuallyHidden>
                  {window.reached ? ' limit reached' : ' near the limit'}
                </VisuallyHidden>
              ) : null}
              {resetText(window.resetsAt, props.now)}
            </span>
          </li>
        );
      })}
      {props.heldUntil === null ? null : (
        <li>
          <UsageHoldTag until={props.heldUntil} now={props.now} />
        </li>
      )}
      {props.updatedAt === null ? null : (
        <li className="rumo-table-sub">updated {agoText(props.updatedAt, props.now)}</li>
      )}
    </ul>
  );
}

function StatusBlock(props: {
  readonly present: PresentMachine;
  readonly now: number;
  readonly grants: boolean;
  readonly onGrant: (grant: boolean) => Promise<unknown>;
}): ReactNode {
  const { present, now, grants } = props;
  const { machine } = present;
  const revoked = machine.revokedAt !== null;
  const usage = useMachineUsages([machine]).get(machine.name);
  const marks = useSaveMarks();
  const { word, since } = presenceWord(present, now);
  const phone = usePhone();
  const compact = phone && !revoked;
  const windows = currentWindows(usage?.windows ?? [], now);
  const lines = usage !== undefined && usage.windows.length === 0 ? usage.lines : [];
  return (
    <section
      className="rumo-settings-section rumo-settings-card"
      aria-labelledby="rumo-machine-status"
    >
      <div className="rumo-settings-section-head">
        <h2 id="rumo-machine-status">Status</h2>
      </div>
      <dl className="rumo-machine-facts-grid" data-phone={phone ? '' : undefined}>
        {compact ? (
          <>
            <dt>{since === null ? 'Added' : present.stopped ? 'Stopped' : 'Last seen'}</dt>
            <dd>
              {since === null
                ? addedOn(machine.createdAt)
                : since.replace(/^(Last seen|Stopped) /, '')}
            </dd>
          </>
        ) : (
          <>
            {word === null && since === null ? null : (
              <>
                <dt>{word === null ? 'Presence' : <PresenceWord word={word} />}</dt>
                <dd>{since ?? (revoked ? 'No CLI reported yet' : 'It has not checked in yet')}</dd>
              </>
            )}
            {revoked ? null : (
              <>
                <dt>
                  <CliState status={machine.clientStatus} />
                </dt>
                <dd>
                  <span>
                    {machine.clientVersion === null
                      ? 'No CLI reported yet'
                      : `Version ${machine.clientVersion}`}
                  </span>
                </dd>
              </>
            )}
          </>
        )}
        {compact ? null : (
          <>
            <dt>Added</dt>
            <dd>{addedOn(machine.createdAt)}</dd>
          </>
        )}
        {windows.length + lines.length === 0 ? null : (
          <>
            <dt>Usage</dt>
            <dd>
              {windows.length === 0 ? (
                lines.join(', ')
              ) : (
                <UsageBars
                  windows={windows}
                  updatedAt={parseTime(machine.usageUpdatedAt)}
                  heldUntil={usage === undefined ? null : holdsUntil(usage.heldUntil, now)}
                  now={now}
                />
              )}
            </dd>
          </>
        )}
        {grants ? (
          <>
            <dt id="rumo-machine-grant">May act as me</dt>
            <dd>
              <Switch
                aria-label={`${machine.name} may act as me`}
                checked={machine.grant}
                aria-disabled={marks.saving === 'grant' || revoked ? true : undefined}
                aria-describedby={revoked ? 'rumo-machine-grant-off' : undefined}
                onChange={(event) => {
                  if (marks.saving === 'grant' || revoked) return;
                  const next = event.currentTarget.checked;
                  void marks.apply(
                    'grant',
                    () =>
                      props.onGrant(next).then(
                        () => true,
                        () => false,
                      ),
                    {
                      failed: `The grant could not be changed. It is still ${machine.grant ? 'on' : 'off'}.`,
                    },
                  );
                }}
              />
              <span aria-hidden="true">{machine.grant ? 'On' : 'Off'}</span>
              {marks.mark?.key === 'grant' && marks.mark.state === 'failed' ? (
                <FormFailure reason={marks.mark.sentence} />
              ) : (
                <SaveMark marks={marks} name="grant" />
              )}
              {revoked ? (
                <span id="rumo-machine-grant-off" className="rumo-reason">
                  {machine.name} is revoked
                </span>
              ) : (
                <p className="rumo-machine-hint">{GRANT_HINT}</p>
              )}
            </dd>
          </>
        ) : null}
      </dl>
    </section>
  );
}

function RevokeBlock(props: {
  readonly name: string;
  readonly revoke: (name: string) => Promise<unknown>;
}): ReactNode {
  const { name } = props;
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const { failure, report, clear } = useFailure();
  const failed = failure !== null;
  const confirmLabel = failed ? 'Try again' : 'Revoke machine';
  const silent = useSilentReason(confirmLabel);
  const confirm = (): void => {
    setBusy(true);
    clear();
    props.revoke(name).then(
      () => void navigate(MACHINES_BASE, { replace: true }),
      (cause: unknown) => {
        report(failureSentence(`${name} could not be revoked.`, cause));
        setBusy(false);
      },
    );
  };
  const close = (): void => {
    setAsking(false);
    clear();
  };
  return (
    <section
      className="rumo-settings-section rumo-settings-card"
      aria-labelledby="rumo-machine-revoke"
    >
      <div className="rumo-settings-section-head">
        <h2 id="rumo-machine-revoke">Revoke machine</h2>
      </div>
      <div className="rumo-machine-revoke">
        <p>{name} will be refused until it is issued a new token.</p>
        <Button
          variant="default"
          className="rumo-button-danger"
          leftSection={<Prohibit size={ICON} weight="bold" aria-hidden="true" />}
          onClick={() => setAsking(true)}
        >
          Revoke machine
        </Button>
      </div>
      <ConfirmDialog
        opened={asking}
        title={`Revoke ${name}?`}
        onClose={close}
        confirmLabel={confirmLabel}
        confirmIcon={
          failed ? (
            <ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />
          ) : (
            <Prohibit size={ICON} weight="bold" aria-hidden="true" />
          )
        }
        busy={busy}
        blocked={silent}
        error={failure?.sentence}
        onConfirm={confirm}
      >
        {name} will be refused until it is issued a new token.
      </ConfirmDialog>
    </section>
  );
}

export function MachineDetailPage(): ReactNode {
  const { name = '' } = useParams();
  const actions = useMachineActions();
  const presence = useMachinePresence();
  const projects = useProjects()?.projects;
  const directories = useMachineDirectories(name);
  const reloadPresence = useReloadPresence();
  const now = useNow();
  const [reissuing, setReissuing] = useState(false);
  const inApp = useServers().transportContext.bridge !== null;
  const phone = usePhone();
  const present = [...(presence.machines ?? []), ...presence.revoked].find(
    (entry) => entry.machine.name === name,
  );
  const versionToInstall = useVersionToInstall(
    present !== undefined && ['outdated', 'incompatible'].includes(present.machine.clientStatus),
  );

  if (MACHINES === undefined || actions === null) return null;

  if (present === undefined) {
    return (
      <SettingsPageFrame section={MACHINES} title="Machines" lead={null}>
        {presence.failed ? (
          <LoadFailed onRetry={reloadPresence}>The machines could not be loaded.</LoadFailed>
        ) : null}
        {presence.machines === undefined && !presence.failed ? <LoadingShape shape="card" /> : null}
        {presence.machines === undefined ? null : (
          <div className="rumo-settings-empty">
            <p>No machine named {name}.</p>
            <Link to={MACHINES_BASE}>Back to Machines</Link>
          </div>
        )}
      </SettingsPageFrame>
    );
  }

  const { word, since } = presenceWord(present, now);
  const status = present.machine.clientStatus;
  const revoked = present.machine.revokedAt !== null;
  const silent = present.lastSeenAt !== null && present.online === false;
  const away = present.stopped
    ? stoppedPageSentence(name, present.stopped)
    : silent
      ? offlineNotice(name, since)
      : null;
  const cli = revoked ? null : cliNotice(present.machine, versionToInstall);
  const tone = status === 'incompatible' ? 'danger' : 'warning';
  return (
    <SettingsPageFrame
      section={MACHINES}
      title={name}
      lead={MACHINE_SCOPE}
      crumb={
        <Link className="rumo-settings-up" data-quiet="" to={MACHINES_BASE}>
          <CaretLeft size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          Machines
        </Link>
      }
      titleEnd={
        <>
          {word === null ? null : <PresenceWord word={word} />}
          {phone && !revoked ? <CliState status={status} /> : null}
          <RevokedTag machine={present.machine} />
        </>
      }
      action={
        inApp ? undefined : (
          <Button
            variant="default"
            className="rumo-button-accent"
            leftSection={<Key size={ICON} weight="bold" aria-hidden="true" />}
            onClick={() => setReissuing(true)}
          >
            Reissue token
          </Button>
        )
      }
    >
      {revoked ? (
        <div className="rumo-settings-notice" role="status">
          <Prohibit size={ICON} weight="bold" aria-hidden="true" />
          <div>
            <p>{name} is refused until it is issued a new token.</p>
          </div>
        </div>
      ) : null}
      {away !== null || cli !== null ? (
        <div className="rumo-settings-notice" role="status" data-tone={tone}>
          <WarningCircle
            size={ICON}
            weight="fill"
            role="img"
            aria-label={tone === 'danger' ? 'Error' : 'Warning'}
          />
          <div>
            {away === null ? null : <p>{away}</p>}
            {cli === null ? null : <p>{cli}</p>}
          </div>
        </div>
      ) : null}
      {inApp ? (
        <div className="rumo-settings-import-line">
          <Unavailable>{REISSUE_NOT_IN_APP}</Unavailable>
        </div>
      ) : null}
      <StatusBlock
        present={present}
        now={now}
        grants={actions.grants}
        onGrant={(grant) => actions.setGrant(name, grant)}
      />
      <MachineTasksSection
        present={present}
        onlineWithinSeconds={presence.onlineWithinSeconds}
        projects={projects}
      />
      <MachineDirectoriesSection machine={name} projects={projects} revoked={revoked} />
      <MachineFeedsSection
        machine={name}
        now={now}
        noDirectories={directories.directories?.length === 0}
        revoked={revoked}
      />
      <MachineSchedulesSection
        machine={name}
        now={now}
        projects={projects}
        directories={directories.directories}
      />
      <MachineCatalogSections machine={name} />
      {revoked ? null : <RevokeBlock name={name} revoke={actions.revoke} />}
      <IssueMachineDialog
        request={reissuing ? { kind: 'reissue', name } : null}
        grant={actions.grants && present.machine.grant}
        issue={actions.issue}
        onClose={() => setReissuing(false)}
      />
    </SettingsPageFrame>
  );
}
