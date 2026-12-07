import { ActionIcon, Button, Combobox, useCombobox } from '@mantine/core';
import { useId, type ReactNode } from 'react';

import { CaretDown, HardDrives } from '../components/icons.js';
import { useCompactShell, usePhone } from '../components/layout-tier.js';
import { useServers } from '../servers/index.js';
import './server-filter.css';

export const ALL_SERVERS_LABEL = 'All servers';
const ALL_VALUE = '';

export function ServerFilterSelect(): ReactNode {
  const listId = useId();
  const { servers, selection, select } = useServers();
  const compact = useCompactShell();
  const phone = usePhone();
  const combobox = useCombobox({ onDropdownClose: () => combobox.resetSelectedOption() });
  if (servers.length < 2) return null;
  const current = servers.find((server) => server.id === selection);
  const label = current === undefined ? ALL_SERVERS_LABEL : current.name;
  const targetProps = {
    role: 'combobox',
    'aria-label': `Server: ${label}`,
    'aria-haspopup': 'listbox',
    'aria-expanded': combobox.dropdownOpened,
    'aria-controls': listId,
    onClick: () => combobox.toggleDropdown(),
  } as const;
  const icon = <HardDrives size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />;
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
        {phone ? (
          <ActionIcon
            variant="default"
            radius="xl"
            size="var(--rumo-touch-target)"
            classNames={{ root: 'rumo-server-filter-icon' }}
            {...targetProps}
          >
            {icon}
          </ActionIcon>
        ) : (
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
            leftSection={icon}
            rightSection={<CaretDown size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />}
            {...targetProps}
          >
            {label}
          </Button>
        )}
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
