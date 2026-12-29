import { CONTRACT } from '@rumo/contract';
import { Button } from '@mantine/core';
import { useState, type ReactNode } from 'react';

import { BUILD_COMMIT } from '../../build-info.js';
import { CloudSlash, Copy } from '../../components/icons.js';
import { Notice } from '../../components/index.js';
import { useServers } from '../../servers/index.js';
import { PART_VERSION } from '../../version.js';
import { shortCommit, versionLabel } from '../../version-label.js';
import { Unavailable } from './settings-parts.js';
import { SettingsTable } from './SettingsTable.js';

export const UNKNOWN_COMMIT = 'not reported';
export const NO_SERVER_VERSION =
  'The server did not report its version. It is offline or signed out.';

interface Row {
  readonly name: string;
  readonly version: string;
  readonly commit: string;
  readonly contract: string;
}

const reportOf = (rows: readonly Row[]): string =>
  rows
    .map((row) => `${row.name}: ${row.version}, commit ${row.commit}, contract ${row.contract}`)
    .join('\n');

export function VersionsPanel(): ReactNode {
  const { active, connectionOf } = useServers();
  const [copy, setCopy] = useState<'copied' | 'refused' | null>(null);
  const view = active === null ? null : connectionOf(active.id);
  const server = view !== null && 'server' in view ? view.server : null;
  const rows: Row[] = [
    {
      name: 'Browser client',
      version: versionLabel(PART_VERSION, BUILD_COMMIT),
      commit: BUILD_COMMIT ?? UNKNOWN_COMMIT,
      contract: String(CONTRACT),
    },
    ...(server === null
      ? []
      : [
          {
            name: 'Server',
            version: versionLabel(server.server.version, server.commit),
            commit: server.commit ?? UNKNOWN_COMMIT,
            contract: String(server.server.contract),
          },
        ]),
  ];
  const copyReport = (): void => {
    navigator.clipboard.writeText(reportOf(rows)).then(
      () => setCopy('copied'),
      () => setCopy('refused'),
    );
  };
  return (
    <div className="rumo-settings-block">
      <div className="rumo-settings-sheet">
        <div className="rumo-settings-sheet-body">
          <div className="rumo-settings-lead">
            <p>Copy them into a bug report.</p>
            <Button
              variant="default"
              className="rumo-button-accent"
              size="xs"
              leftSection={<Copy size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
              onClick={copyReport}
            >
              Copy for a bug report
            </Button>
          </div>
          {copy === 'copied' ? (
            <Notice tone="ok">Copied. Paste it into the bug report.</Notice>
          ) : null}
          {copy === 'refused' ? (
            <Notice tone="danger">The browser did not allow copying.</Notice>
          ) : null}
          {server === null ? (
            <Unavailable icon={CloudSlash}>{NO_SERVER_VERSION}</Unavailable>
          ) : null}
        </div>
        <SettingsTable
          label="Versions"
          columns={[
            { label: 'Part' },
            { label: 'Version' },
            { label: 'Commit' },
            { label: 'Contract' },
          ]}
        >
          {rows.map((row) => (
            <tr key={row.name}>
              <th scope="row">{row.name}</th>
              <td className="rumo-mono" data-label="Version">
                {row.version}
              </td>
              <td
                className={row.commit === UNKNOWN_COMMIT ? 'rumo-table-quiet' : 'rumo-mono'}
                data-label="Commit"
              >
                {row.commit === UNKNOWN_COMMIT ? row.commit : shortCommit(row.commit)}
              </td>
              <td data-label="Contract">{row.contract}</td>
            </tr>
          ))}
        </SettingsTable>
      </div>
    </div>
  );
}
