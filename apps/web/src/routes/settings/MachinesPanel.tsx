import { Button } from '@mantine/core';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { Plus } from '../../components/icons.js';
import { LoadFailed, LoadingShape } from '../../components/index.js';
import { MACHINE_NOT_IN_APP, useMachineActions, type IssueRequest } from '../../machines/index.js';
import { useServers } from '../../servers/index.js';
import {
  RevokedTag,
  useMachinePresence,
  type PresentMachine,
} from '../../components/machines/index.js';
import { useFeeds, useSchedules } from '../automation/index.js';
import { useTaskList } from '../../tasks/task-list.js';
import { useNow } from '../../time/clock.js';
import { CliState } from './CliState.js';
import { IssueMachineDialog } from './IssueMachineDialog.js';
import {
  useDirectoryCounts,
  useMachineUsages,
  useReloadPresence,
  useVersionToInstall,
  type MachineUsage,
} from './machine-detail-data.js';
import {
  countsLine,
  currentWindows,
  holdsUntil,
  runningText,
  needsAction,
  presenceWord,
  windowText,
  type MachineCounts,
} from './machine-model.js';
import { PresenceWord } from './PresenceWord.js';
import { machineHref } from './settings-sections.js';
import { Unavailable } from './settings-parts.js';
import { SettingsTable, type TableColumn } from './SettingsTable.js';
import { UsageHoldTag } from './UsageHoldTag.js';
import { addedOn } from '../../time/format.js';

export const NO_MACHINES = 'No machines are set up.';
export const MACHINES_FAILED = 'The machines could not be loaded.';

function useCounts(machines: readonly string[]): (name: string) => MachineCounts {
  const directories = useDirectoryCounts(machines);
  const feeds = useFeeds();
  const schedules = useSchedules(null);
  const { tasks } = useTaskList();
  const running = useMemo(() => {
    if (tasks.data === undefined) return null;
    const counted = new Map<string, number>();
    for (const { task } of tasks.data) {
      if (task.status !== 'running' || task.machine === null) continue;
      counted.set(task.machine, (counted.get(task.machine) ?? 0) + 1);
    }
    return counted;
  }, [tasks.data]);
  return (name) => {
    const group = feeds?.machines?.find((candidate) => candidate.name === name);
    return {
      directories: directories.get(name) ?? null,
      feeds: group === undefined || !group.readable ? null : group.feeds.length,
      pinned:
        schedules?.schedules === undefined
          ? null
          : schedules.schedules.filter((view) => view.wire.machine === name).length,
      running: running === null ? null : (running.get(name) ?? 0),
    };
  };
}

const COLUMNS: readonly TableColumn[] = [
  { label: 'Machine' },
  { label: 'Presence' },
  { label: 'CLI' },
  { label: 'Usage' },
];
const GRANT_COLUMN: TableColumn = { label: 'May act as me' };

function CliCell(props: {
  readonly present: PresentMachine;
  readonly versionToInstall: string | null;
}): ReactNode {
  const { clientStatus, clientVersion, revokedAt } = props.present.machine;
  const installs =
    revokedAt === null && (clientStatus === 'outdated' || clientStatus === 'incompatible');
  if (!needsAction(clientStatus)) return <td data-label="CLI" />;
  return (
    <td data-label="CLI">
      <div>
        {clientVersion === null && !installs ? (
          <span className="rumo-table-quiet">No CLI reported</span>
        ) : (
          <CliState status={clientStatus} version={clientVersion} />
        )}
        {installs && props.versionToInstall !== null ? (
          <div className="rumo-table-sub">Install {props.versionToInstall}</div>
        ) : null}
      </div>
    </td>
  );
}

function UsageCell(props: {
  readonly usage: MachineUsage | undefined;
  readonly now: number;
}): ReactNode {
  const { usage, now } = props;
  const windows = currentWindows(usage?.windows ?? [], now);
  const until = usage === undefined ? null : holdsUntil(usage.heldUntil, now);
  return (
    <td data-label="Usage">
      <div>
        {windows.length === 0 ? (
          <span aria-label="No usage reported">—</span>
        ) : (
          windows.map(windowText).join(' · ')
        )}
        {until === null ? null : (
          <div className="rumo-table-sub">
            <UsageHoldTag until={until} now={now} />
          </div>
        )}
      </div>
    </td>
  );
}

function MachineRow(props: {
  readonly present: PresentMachine;
  readonly counts: MachineCounts;
  readonly usage: MachineUsage | undefined;
  readonly grants: boolean;
  readonly versionToInstall: string | null;
  readonly now: number;
}): ReactNode {
  const { present, counts, usage, grants, now } = props;
  const { machine } = present;
  const { word, since } = presenceWord(present, now);
  const has = [...countsLine(counts), ...runningText(counts.running)];
  return (
    <tr>
      <td>
        <Link to={machineHref(machine.name)} className="rumo-table-name">
          {machine.name}
        </Link>
        {has.length === 0 ? null : <div className="rumo-table-sub">{has.join(' · ')}</div>}
        <div className="rumo-table-sub">
          {machine.revokedAt === null ? (
            `Added ${addedOn(machine.createdAt)}`
          ) : (
            <RevokedTag machine={machine} />
          )}
        </div>
      </td>
      <td data-label="Presence">
        <div>
          {word === null ? null : <PresenceWord word={word} />}
          {since === null ? null : <div className="rumo-table-sub">{since}</div>}
        </div>
      </td>
      <CliCell present={present} versionToInstall={props.versionToInstall} />
      <UsageCell usage={usage} now={now} />
      {grants ? (
        <td data-label="May act as me">{machine.grant ? <strong>On</strong> : 'Off'}</td>
      ) : null}
    </tr>
  );
}

export function MachinesPanel(): ReactNode {
  const data = useMachineActions();
  const presence = useMachinePresence();
  const retry = useReloadPresence();
  const now = useNow();
  const rows = [...(presence.machines ?? []), ...presence.revoked];
  const countsOf = useCounts(rows.map((entry) => entry.machine.name));
  const usages = useMachineUsages(presence.machines?.map((entry) => entry.machine) ?? []);
  const versionToInstall = useVersionToInstall(
    presence.machines?.some(({ machine }) =>
      ['outdated', 'incompatible'].includes(machine.clientStatus),
    ) === true,
  );
  const inApp = useServers().transportContext.bridge !== null;
  const [issuing, setIssuing] = useState<IssueRequest | null>(null);
  if (data === null) return null;
  return (
    <div className="rumo-settings-block">
      <div className="rumo-settings-lead">
        <p>
          Machines run the agents. Each one signs in with its own token, shown once when you add or
          reissue it. Feeds and schedules across every machine are on{' '}
          <Link to="/automation">Automation</Link>.
        </p>
        {inApp ? null : (
          <Button
            variant="default"
            className="rumo-button-accent rumo-settings-page-action"
            leftSection={<Plus size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
            onClick={() => setIssuing({ kind: 'add' })}
          >
            Add machine
          </Button>
        )}
      </div>
      {inApp ? (
        <div className="rumo-settings-import-line">
          <Unavailable>{MACHINE_NOT_IN_APP}</Unavailable>
        </div>
      ) : null}
      {presence.failed ? <LoadFailed onRetry={retry}>{MACHINES_FAILED}</LoadFailed> : null}
      {presence.machines === undefined && !presence.failed ? <LoadingShape shape="rows" /> : null}
      {presence.machines !== undefined && rows.length === 0 ? (
        <p className="rumo-settings-note">{NO_MACHINES}</p>
      ) : null}
      {rows.length === 0 ? null : (
        <SettingsTable
          label="Machines"
          className="rumo-machine-table"
          columns={data.grants ? [...COLUMNS, GRANT_COLUMN] : COLUMNS}
        >
          {rows.map((present) => (
            <MachineRow
              key={present.machine.name}
              present={present}
              counts={countsOf(present.machine.name)}
              usage={usages.get(present.machine.name)}
              grants={data.grants}
              versionToInstall={versionToInstall}
              now={now}
            />
          ))}
        </SettingsTable>
      )}
      <IssueMachineDialog request={issuing} issue={data.issue} onClose={() => setIssuing(null)} />
    </div>
  );
}
