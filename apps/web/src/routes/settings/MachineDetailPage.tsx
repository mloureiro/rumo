import { Alert, Button, Switch } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';

import { ArrowsClockwise, CaretRight, Desktop, Prohibit, Pulse } from '../../components/icons.js';
import { ConfirmDialog, SaveMark, useSaveMarks } from '../../components/index.js';
import { LookBadge } from '../../components/LookBadge.js';
import { useMachinePresence, type PresentMachine } from '../../components/machines/index.js';
import { useProjects } from '../../projects/index.js';
import { useNow } from '../board/clock.js';
import { IssueMachineDialog } from './IssueMachineDialog.js';
import { MachineDirectoriesSection } from './MachineDirectoriesSection.js';
import { MachineFeedsSection, MachineSchedulesSection } from './MachineWorkSections.js';
import { useMachineActions } from './machine-data.js';
import { useMachineDirectories, useMachineUsage } from './machine-detail-data.js';
import { CLI_LOOKS, PRESENCE_LOOKS } from './machine-looks.js';
import { addedOn, needsAction, presenceWord } from './machine-model.js';
import { MACHINES_BASE, SETTINGS_SECTIONS } from './settings-sections.js';
import { SettingsPageFrame } from './SettingsPageFrame.js';

export const MACHINE_SCOPE =
  'Only this machine: its directories, its feeds and the schedules pinned to it.';
export const GRANT_HINT = 'Defaults to off for a new machine.';

const ICON = 'var(--rumo-icon-md)';
const MACHINES_SECTION = SETTINGS_SECTIONS.find((section) => section.path === 'machines');
const MACHINES =
  MACHINES_SECTION === undefined ? undefined : { ...MACHINES_SECTION, scopeIcon: Desktop };

const offlineNotice = (name: string, since: string | null): string =>
  `${name} has not checked in within the server's online window${
    since === null ? '' : ` (${since.charAt(0).toLowerCase()}${since.slice(1)})`
  }. Pause, Run now and new tasks pinned to it wait until it does.`;

function StatusBlock(props: {
  readonly present: PresentMachine;
  readonly now: number;
  readonly grants: boolean;
  readonly onGrant: (grant: boolean) => Promise<unknown>;
}): ReactNode {
  const { present, now, grants } = props;
  const { machine } = present;
  const usage = useMachineUsage(machine);
  const marks = useSaveMarks();
  const { word, since } = presenceWord(present, now);
  const grantFailed = marks.mark?.key === 'grant' && marks.mark.state === 'failed';
  return (
    <section className="rumo-settings-section" aria-labelledby="rumo-machine-status">
      <div className="rumo-settings-section-head">
        <Pulse size={ICON} weight="bold" aria-hidden="true" />
        <h2 id="rumo-machine-status">Status</h2>
      </div>
      <dl className="rumo-machine-facts-grid">
        <dt>Status</dt>
        <dd>
          {word === null ? null : <LookBadge look={PRESENCE_LOOKS[word]} />}
          {since === null ? null : <span>{since}</span>}
        </dd>
        <dt>CLI</dt>
        <dd>
          <LookBadge look={CLI_LOOKS[machine.clientStatus]} />
          {machine.clientVersion === null ? null : <span>Version {machine.clientVersion}</span>}
        </dd>
        {grants ? (
          <>
            <dt id="rumo-machine-grant">May act as me</dt>
            <dd>
              <Switch
                aria-label={`${machine.name} may act as me`}
                checked={machine.grant}
                disabled={marks.saving === 'grant'}
                onChange={(event) => {
                  const next = event.currentTarget.checked;
                  void marks.apply('grant', () =>
                    props.onGrant(next).then(
                      () => true,
                      () => false,
                    ),
                  );
                }}
              />
              <span>{GRANT_HINT}</span>
              {grantFailed ? (
                <span className="rumo-settings-error" role="alert">
                  The grant could not be changed. It is still {machine.grant ? 'on' : 'off'}.
                </span>
              ) : (
                <SaveMark marks={marks} name="grant" />
              )}
            </dd>
          </>
        ) : null}
        <dt>Added</dt>
        <dd>{addedOn(machine.createdAt)}</dd>
        {usage.length === 0 ? null : (
          <>
            <dt>Usage</dt>
            <dd>{usage.join(', ')}</dd>
          </>
        )}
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
  const [failed, setFailed] = useState(false);
  const confirm = (): void => {
    setBusy(true);
    setFailed(false);
    props.revoke(name).then(
      () => void navigate(MACHINES_BASE, { replace: true }),
      () => {
        setFailed(true);
        setBusy(false);
      },
    );
  };
  const close = (): void => {
    setAsking(false);
    setFailed(false);
  };
  return (
    <section className="rumo-settings-section" aria-labelledby="rumo-machine-revoke">
      <div className="rumo-settings-section-head">
        <Prohibit size={ICON} weight="bold" aria-hidden="true" />
        <h2 id="rumo-machine-revoke">Revoke machine</h2>
      </div>
      <p className="rumo-settings-note">{name} will be refused until it is issued a new token.</p>
      <div>
        <Button
          variant="subtle"
          color="var(--rumo-danger)"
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
        confirmLabel={failed ? 'Try again' : 'Revoke machine'}
        confirmIcon={
          failed ? (
            <ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />
          ) : (
            <Prohibit size={ICON} weight="bold" aria-hidden="true" />
          )
        }
        busy={busy}
        error={failed ? `${name} could not be revoked. The server did not answer.` : undefined}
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
  const now = useNow();
  const [reissuing, setReissuing] = useState(false);
  const present = presence.machines?.find((entry) => entry.machine.name === name);

  if (MACHINES === undefined || actions === null) return null;

  if (present === undefined) {
    return (
      <SettingsPageFrame section={MACHINES} title={name} scope={MACHINE_SCOPE}>
        {presence.failed ? (
          <Alert color="var(--rumo-danger)" role="alert">
            The machines could not be loaded.
          </Alert>
        ) : null}
        {presence.machines === undefined && !presence.failed ? (
          <div className="rumo-settings-skeleton" aria-hidden="true" />
        ) : null}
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
  return (
    <SettingsPageFrame
      section={MACHINES}
      title={name}
      scope={MACHINE_SCOPE}
      crumb={
        <nav className="rumo-settings-crumb" aria-label="Breadcrumb">
          <Link to={MACHINES_BASE}>Machines</Link>
          <CaretRight size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
          <span aria-current="page">{name}</span>
        </nav>
      }
      titleEnd={word === null ? undefined : <LookBadge look={PRESENCE_LOOKS[word]} />}
      action={
        <Button
          variant="default"
          color="var(--rumo-accent-text)"
          leftSection={<ArrowsClockwise size={ICON} weight="bold" aria-hidden="true" />}
          onClick={() => setReissuing(true)}
        >
          Reissue token
        </Button>
      }
    >
      {present.online === false || needsAction(status) ? (
        <div className="rumo-settings-notice" role="status">
          {present.online === false ? <p>{offlineNotice(name, since)}</p> : null}
          {needsAction(status) ? (
            <p>
              {status === 'incompatible'
                ? `Its CLI is incompatible with this server: update it on ${name}.`
                : status === 'unknown'
                  ? `Its CLI version is unknown: update it on ${name}.`
                  : `Its CLI is outdated: update it on ${name}.`}
            </p>
          ) : null}
        </div>
      ) : null}
      <StatusBlock
        present={present}
        now={now}
        grants={actions.grants}
        onGrant={(grant) => actions.setGrant(name, grant)}
      />
      <MachineDirectoriesSection machine={name} projects={projects} />
      <MachineFeedsSection machine={name} now={now} />
      <MachineSchedulesSection
        machine={name}
        now={now}
        projects={projects}
        directories={directories.directories}
      />
      <RevokeBlock name={name} revoke={actions.revoke} />
      <IssueMachineDialog
        request={reissuing ? { kind: 'reissue', name } : null}
        issue={actions.issue}
        onClose={() => setReissuing(false)}
      />
    </SettingsPageFrame>
  );
}
