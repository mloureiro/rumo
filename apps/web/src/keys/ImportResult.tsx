import { Table } from '@mantine/core';
import type { ReactNode } from 'react';

import type { ImportedTable } from './account-import.js';
import { stageName } from './import-progress.js';
import './import-progress.css';

export function ImportResult(props: { readonly tables: readonly ImportedTable[] }): ReactNode {
  if (props.tables.length === 0) return null;
  return (
    <Table className="rumo-import-result" aria-label="Import result">
      <Table.Thead>
        <Table.Tr>
          <Table.Th scope="col">Table</Table.Th>
          <Table.Th scope="col">Inserted</Table.Th>
          <Table.Th scope="col">Already here</Table.Th>
          <Table.Th scope="col">Invalid</Table.Th>
          <Table.Th scope="col">Orphaned</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {props.tables.map((row) => (
          <Table.Tr key={row.table}>
            <Table.Th scope="row">{stageName(row.table)}</Table.Th>
            <Table.Td>{row.inserted}</Table.Td>
            <Table.Td>{row.existing}</Table.Td>
            <Table.Td>{row.invalid}</Table.Td>
            <Table.Td>{row.orphaned}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  );
}
