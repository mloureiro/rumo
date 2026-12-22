import { Button } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { CaretRight, Desktop, Plus } from '../../components/icons.js';
import { LoadFailed } from '../../components/index.js';
import { LookBadge } from '../../components/LookBadge.js';
import { MACHINE_NOT_IN_APP, useMachineActions, type IssueRequest } from '../../machines/index.js';
import { useServers } from '../../servers/index.js';
import { useMachinePresence, type PresentMachine } from '../../components/machines/index.js';
import { useFeeds, useSchedules } from '../automation/index.js';
import { useNow } from '../../time/clock.js';
import { IssueMachineDialog } from './IssueMachineDialog.js';
import { useDirectoryCounts, useReloadPresence } from './machine-detail-data.js';
import { CLI_LOOKS, PRESENCE_LOOKS } from './machine-looks.js';
import {
  addedOn,
  countsLine,
  needsAction,
  presenceWord,
  type MachineCounts,
} from './machine-model.js';
import { machineHref } from './settings-sections.js';
import { Unavailable } from './settings-parts.js';
import { ServersSection } from './ServersSection.js';

export const NO_MACHINES = 'No machines are set up.';
export const MACHINES_FAILED = 'The machines could not be loaded.';

function useCounts(machines: readonly string[]): (name: string) => MachineCounts {
  const directories = useDirectoryCounts(machines);
  const feeds = useFeeds();
  const schedules = useSchedules(null);
  return (name) => {
    const group = feeds?.machines?.find((candidate) => candidate.name === name);
    return {
      directories: directories.get(name) ?? null,
      feeds: group === undefined || !group.readable ? null : group.feeds.length,
      pinned:
        schedules?.schedules === undefined
          ? null
          : schedules.schedules.filter((view) => view.wire.machine === name).length,
    };
  };
}

function MachineRow(props: {
  readonly present: PresentMachine;
  readonly counts: MachineCounts;
  readonly now: number;
}): ReactNode {
  const { present, counts, now } = props;
  const { machine } = present;
  const { word, since } = presenceWord(present, now);
  const facts = [
    machine.clientVersion === null ? 'No CLI reported' : `CLI ${machine.clientVersion}`,
    ...(since === null ? [`Added ${addedOn(machine.createdAt)}`] : [since]),
    ...countsLine(counts),
  ];
  return (
    <li>
      <Link to={machineHref(machine.name)} className="rumo-machine-row">
        <Desktop size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
        <span className="rumo-machine-text">
          <span className="rumo-machine-head">
            <span className="rumo-machine-name">{machine.name}</span>
            {word === null ? null : <LookBadge look={PRESENCE_LOOKS[word]} />}
            {needsAction(machine.clientStatus) ? (
              <LookBadge look={CLI_LOOKS[machine.clientStatus]} />
            ) : null}
          </span>
          <span className="rumo-machine-facts">{facts.join(' · ')}</span>
        </span>
        <CaretRight size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
      </Link>
    </li>
  );
}

export function MachinesPanel(): ReactNode {
  const data = useMachineActions();
  const presence = useMachinePresence();
  const retry = useReloadPresence();
  const now = useNow();
  const countsOf = useCounts(presence.machines?.map((entry) => entry.machine.name) ?? []);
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
            color="var(--rumo-accent-text)"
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
      {presence.machines === undefined && !presence.failed ? (
        <div className="rumo-settings-skeleton" aria-hidden="true" />
      ) : null}
      {presence.machines?.length === 0 ? <p className="rumo-settings-note">{NO_MACHINES}</p> : null}
      {presence.machines === undefined || presence.machines.length === 0 ? null : (
        <ul className="rumo-machine-list" aria-label="Machines">
          {presence.machines.map((present) => (
            <MachineRow
              key={present.machine.name}
              present={present}
              counts={countsOf(present.machine.name)}
              now={now}
            />
          ))}
        </ul>
      )}
      <ServersSection />
      <IssueMachineDialog request={issuing} issue={data.issue} onClose={() => setIssuing(null)} />
    </div>
  );
}
