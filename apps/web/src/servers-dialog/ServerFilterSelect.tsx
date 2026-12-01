import { Button, Combobox, useCombobox } from '@mantine/core';
import { useId, type ReactNode } from 'react';

import { CaretDown, HardDrives } from '../components/icons.js';
import { useCompactShell } from '../components/layout-tier.js';
import { useServers } from '../servers/index.js';
import './server-filter.css';

export const ALL_SERVERS_LABEL = 'All servers';
const ALL_VALUE = '';

export function ServerFilterSelect(): ReactNode {
  const listId = useId();
  const { servers, selection, select } = useServers();
  const compact = useCompactShell();
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() });
  if (servers.length < 2) return null;
  const current = servers.find((server) => server.id === selection);
  return (
    <Combobox
      store={combobox}
      width={220}
      position="bottom-start"
      onOptionSubmit={(value) => {
        select(value === ALL_VALUE ? null : value);
        combobox.closeDropdown();
      }}
    >
      <Combobox.Target withAriaAttributes={false}>
        <Button
          variant="default"
          radius="xl"
          h={compact ? 44 : 'var(--rumo-pill-h)'}
          classNames={{
            root: 'rumo-server-filter',
            label: 'rumo-server-filter-label',
            section: 'rumo-server-filter-section',
          }}
          px="sm"
          leftSection={<HardDrives size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />}
          rightSection={<CaretDown size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />}
          role="combobox"
          aria-label="Server"
          aria-haspopup="listbox"
          aria-expanded={combobox.dropdownOpened}
          aria-controls={listId}
          onClick={() => combobox.toggleDropdown()}
        >
          {current === undefined ? ALL_SERVERS_LABEL : current.name}
        </Button>
      </Combobox.Target>
      <Combobox.Dropdown>
        <Combobox.Options id={listId}>
          <Combobox.Option value={ALL_VALUE} active={current === undefined}>
            {ALL_SERVERS_LABEL}
          </Combobox.Option>
          {servers.map((server) => (
            <Combobox.Option key={server.id} value={server.id} active={server.id === selection}>
              {server.name}
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  );
}
