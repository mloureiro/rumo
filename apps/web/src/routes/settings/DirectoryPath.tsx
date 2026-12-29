import type { ReactNode } from 'react';

import { LockSimple } from '../../components/icons.js';
import { UNREADABLE_DIRECTORY } from '../../projects/declared-directories.js';
import { CopyDirectory } from './CopyDirectory.js';

export function DirectoryPathCell(props: {
  readonly path: string;
  readonly label?: string;
}): ReactNode {
  const unreadable = props.path === UNREADABLE_DIRECTORY;
  return (
    <td
      className="rumo-dir-path"
      data-label={props.label}
      data-unreadable={unreadable ? '' : undefined}
    >
      {unreadable ? (
        <LockSimple size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
      ) : null}
      {props.path}
    </td>
  );
}

export function DirectoryCopyCell(props: { readonly path: string }): ReactNode {
  return (
    <td className="rumo-dir-copy rumo-table-end">
      {props.path === UNREADABLE_DIRECTORY ? null : <CopyDirectory path={props.path} />}
    </td>
  );
}
