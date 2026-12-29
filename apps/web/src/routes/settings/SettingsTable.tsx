import type { ReactNode } from 'react';
import { VisuallyHidden } from '@mantine/core';

import './settings-table.css';

export interface TableColumn {
  readonly label: string;
  readonly hidden?: boolean;
}

export function SettingsTable(props: {
  readonly label: string;
  readonly columns: readonly TableColumn[];
  readonly className?: string;
  readonly children: ReactNode;
}): ReactNode {
  const { label, columns, className } = props;
  return (
    <div className="rumo-table-frame">
      <table
        className={className === undefined ? 'rumo-table' : `rumo-table ${className}`}
        aria-label={label}
      >
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.label} scope="col">
                {column.hidden === true ? (
                  <VisuallyHidden>{column.label}</VisuallyHidden>
                ) : (
                  column.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{props.children}</tbody>
      </table>
    </div>
  );
}
