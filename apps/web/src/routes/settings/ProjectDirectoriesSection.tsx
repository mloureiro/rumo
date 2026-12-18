import { Alert, Button } from '@mantine/core';
import type { DirectoryRefusal } from '@rumo/contract';
import { useState, type ReactNode } from 'react';

import { Desktop, FolderOpen, Hourglass, Warning, WifiSlash, X } from '../../components/icons.js';
import type { PresentMachine } from '../../components/machines/index.js';
import { agoText, parseTime } from '../../time/format.js';
import { AddDirectoryForm } from './AddDirectoryForm.js';
import {
  type AddOutcome,
  type ProjectDirectory,
  type ProjectDirectoryData,
  type ProjectRequest,
} from './project-detail-data.js';

export const PROJECT_DIRECTORIES_FAILED = 'The directories could not be loaded.';
export const DISMISS_FAILED = 'The request could not be dismissed. It is still listed.';
export const noDirectoryYet = (project: string): string =>
  `No directory yet. Tasks of ${project} wait until a machine has one.`;
export const cannotAdd = (server: string): ReactNode => (
  <>
    {server} cannot add directories from the board. Update the server, or run{' '}
    <code>rumo dirs add</code> on the machine.
  </>
);

const ICON = 'var(--rumo-icon-md)';

export const refusalSentence = (machine: string, reason: DirectoryRefusal | null): ReactNode => {
  switch (reason) {
    case 'not-found':
      return `No such folder on ${machine}.`;
    case 'not-a-directory':
      return `That path on ${machine} is a file, not a folder.`;
    case 'already-listed':
      return `${machine} already lists that folder.`;
    case 'too-many':
      return (
        <>
          {machine} lists the most directories it can. Remove one with <code>rumo dirs rm</code>.
        </>
      );
    case null:
      return `${machine} refused that folder.`;
  }
};

function MachineCell(props: { readonly machine: string; readonly offline: boolean }): ReactNode {
  return (
    <span className="rumo-dir-machine">
      {props.offline ? (
        <WifiSlash size={ICON} weight="bold" aria-label="Offline" role="img" />
      ) : (
        <Desktop size={ICON} weight="bold" aria-hidden="true" />
      )}
      <span>{props.machine}</span>
    </span>
  );
}

function RequestRow(props: {
  readonly request: ProjectRequest;
  readonly offline: boolean;
  readonly onDismiss: (id: string) => void;
}): ReactNode {
  const { request, offline } = props;
  return (
    <tr className="rumo-dir-request" data-state={request.state}>
      <td>
        <MachineCell machine={request.machine} offline={offline} />
      </td>
      <td className="rumo-dir-path rumo-dir-pending-path">{request.path}</td>
      <td colSpan={2}>
        <div className="rumo-dir-status">
          {request.state === 'pending' ? (
            <span className="rumo-dir-status-text">
              <Hourglass size={ICON} weight="regular" aria-hidden="true" />
              <span>
                {offline
                  ? `Waiting for ${request.machine}, which is offline.`
                  : `Waiting for ${request.machine}…`}
              </span>
            </span>
          ) : (
            <>
              <span className="rumo-dir-status-text" data-refused="">
                <Warning size={ICON} weight="bold" aria-hidden="true" />
                <span>{refusalSentence(request.machine, request.reason)}</span>
              </span>
              <Button
                variant="default"
                size="compact-sm"
                leftSection={<X size={ICON} weight="bold" aria-hidden="true" />}
                aria-label={`Dismiss ${request.path}`}
                onClick={() => props.onDismiss(request.id)}
              >
                Dismiss
              </Button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

function DirectoryRow(props: {
  readonly directory: ProjectDirectory;
  readonly offline: boolean;
  readonly now: number;
  readonly showLastUsed: boolean;
}): ReactNode {
  const { directory, now } = props;
  const used = parseTime(directory.lastUsedAt);
  return (
    <tr>
      <td>
        <MachineCell machine={directory.machine} offline={props.offline} />
      </td>
      <td className="rumo-dir-path">{directory.path}</td>
      <td className="rumo-dir-repo" data-empty={directory.repo === null ? '' : undefined}>
        {directory.repo ?? <span aria-label="No repository">—</span>}
      </td>
      {props.showLastUsed ? (
        <td className="rumo-dir-used">{used === null ? 'Never' : agoText(used, now)}</td>
      ) : null}
    </tr>
  );
}

export function ProjectDirectoriesSection(props: {
  readonly project: string;
  readonly server: string;
  readonly data: ProjectDirectoryData;
  readonly machines: readonly PresentMachine[];
  readonly now: number;
  readonly onAdd: (machine: string, path: string) => Promise<AddOutcome>;
  readonly onDismiss: (id: string) => Promise<boolean>;
}): ReactNode {
  const { data, machines, now } = props;
  const [dismissFailed, setDismissFailed] = useState(false);
  const dismiss = (id: string): void => {
    setDismissFailed(false);
    void props.onDismiss(id).then((done) => setDismissFailed(!done));
  };
  const { directories, requests } = data;
  const offline = (name: string): boolean =>
    machines.find((present) => present.machine.name === name)?.online === false;
  const empty = directories?.length === 0 && requests.length === 0;
  const table = directories !== undefined && (directories.length > 0 || requests.length > 0);
  return (
    <section className="rumo-settings-section" aria-labelledby="rumo-project-directories">
      <div className="rumo-settings-section-head">
        <FolderOpen size={ICON} weight="bold" aria-hidden="true" />
        <h2 id="rumo-project-directories">Directories</h2>
        {directories === undefined || directories.length === 0 ? null : (
          <span className="rumo-settings-count-text">{directories.length}</span>
        )}
      </div>
      {data.failed ? (
        <Alert color="var(--rumo-danger)" role="alert">
          {PROJECT_DIRECTORIES_FAILED}
        </Alert>
      ) : null}
      {data.offered && directories === undefined && !data.failed ? (
        <div className="rumo-settings-skeleton" aria-hidden="true" />
      ) : null}
      {empty ? (
        <div className="rumo-settings-empty">
          <p>{noDirectoryYet(props.project)}</p>
        </div>
      ) : null}
      {table ? (
        <table className="rumo-dir-table rumo-project-dir-table">
          <thead>
            <tr>
              <th scope="col">Machine</th>
              <th scope="col">Path</th>
              <th scope="col">Repository</th>
              {data.canAdd ? <th scope="col">Last used</th> : null}
            </tr>
          </thead>
          <tbody>
            {directories.map((directory) => (
              <DirectoryRow
                key={directory.id}
                directory={directory}
                offline={offline(directory.machine)}
                now={now}
                showLastUsed={data.canAdd}
              />
            ))}
            {requests.map((request) => (
              <RequestRow
                key={request.id}
                request={request}
                offline={offline(request.machine)}
                onDismiss={dismiss}
              />
            ))}
          </tbody>
        </table>
      ) : null}
      {dismissFailed ? (
        <Alert color="var(--rumo-danger)" role="alert">
          {DISMISS_FAILED}
        </Alert>
      ) : null}
      {data.canAdd ? (
        <AddDirectoryForm machines={machines} onAdd={props.onAdd} />
      ) : (
        <p className="rumo-settings-note">{cannotAdd(props.server)}</p>
      )}
    </section>
  );
}
