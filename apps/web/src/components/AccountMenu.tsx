import { ActionIcon, Button, Group, Menu, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useState, type ReactNode } from 'react';

import { LockMenuItem, useKeys } from '../keys/index.js';
import { useServers } from '../servers/index.js';
import { ServersDialog } from '../servers-dialog/index.js';
import { ColorSchemeItems } from './ColorSchemeItems.js';
import { CaretDown, HardDrives, UserCircle } from './icons.js';
import { useCompactShell } from './layout-tier.js';
import { settingsBlocked } from './shell-state.js';
import { SignOutMenuItem } from './SignOutMenuItem.js';

export function AccountMenu(): ReactNode {
  const { active, connectionOf } = useServers();
  const { state } = useKeys();
  const [serversOpened, servers] = useDisclosure(false);
  const [menuOpened, setMenuOpened] = useState(false);
  const closeMenu = (): void => setMenuOpened(false);
  const view = active === null ? null : connectionOf(active.id);
  const signedInTo =
    view?.state === 'up' && view.server.session === 'valid' ? (active?.name ?? null) : null;
  const unlocked = state.status === 'unlocked';
  const blocked = settingsBlocked(view, state.status);
  const compact = useCompactShell();
  return (
    <>
      <Menu position="bottom-end" width={240} opened={menuOpened} onChange={setMenuOpened}>
        <Menu.Target>
          {compact ? (
            <ActionIcon variant="subtle" color="var(--rumo-text)" size={44} aria-label="Account">
              <UserCircle size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
            </ActionIcon>
          ) : (
            <Button variant="default" aria-label="Account" px="xs">
              <Group component="span" gap={4} wrap="nowrap">
                <UserCircle size="var(--rumo-icon-lg)" weight="bold" aria-hidden="true" />
                <CaretDown size="var(--rumo-icon-sm)" weight="bold" aria-hidden="true" />
              </Group>
            </Button>
          )}
        </Menu.Target>
        <Menu.Dropdown>
          {signedInTo === null ? null : (
            <Menu.Label>
              Signed in to{' '}
              <Text component="span" inherit fw={600} c="var(--rumo-text-strong)">
                {signedInTo}
              </Text>
            </Menu.Label>
          )}
          {blocked ? (
            <>
              <Menu.Item
                leftSection={
                  <HardDrives size="var(--rumo-icon-md)" weight="bold" aria-hidden="true" />
                }
                onClick={servers.open}
              >
                Servers…
              </Menu.Item>
              <Menu.Divider />
            </>
          ) : null}
          <ColorSchemeItems />
          {unlocked || signedInTo !== null ? <Menu.Divider /> : null}
          {unlocked ? <LockMenuItem onDone={closeMenu} /> : null}
          {signedInTo === null ? null : <SignOutMenuItem onDone={closeMenu} />}
        </Menu.Dropdown>
      </Menu>
      <ServersDialog opened={serversOpened} onClose={servers.close} />
    </>
  );
}
